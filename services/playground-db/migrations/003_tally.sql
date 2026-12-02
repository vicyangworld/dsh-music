-- B2b: immutable authoritative tally, crypto proof and winner lock.
-- Internal service-side functions only. No network, extensions, or paid services.
-- The scheduler must durably store the precommitted secret before opening a round;
-- this migration accepts its reveal, and verifies it against rounds.tie_commit.
BEGIN;
SET LOCAL search_path=playground,pg_catalog;
CREATE TABLE round_tallies (
 round_id uuid PRIMARY KEY REFERENCES rounds,
 operator_ref text NOT NULL CHECK(char_length(btrim(operator_ref)) BETWEEN 1 AND 128),
 verdicts jsonb NOT NULL CHECK(jsonb_typeof(verdicts)='object'),
 reveal text NOT NULL CHECK(reveal ~ '^[0-9a-f]{64}$'),
 tally_hash text NOT NULL CHECK(tally_hash ~ '^[0-9a-f]{64}$'),
 counts jsonb NOT NULL CHECK(jsonb_typeof(counts)='array'),
 valid_votes integer NOT NULL CHECK(valid_votes>=0),
 invalid_votes integer NOT NULL CHECK(invalid_votes>=0),
 winner uuid, proof jsonb,
 locked_at timestamptz NOT NULL, write_deadline timestamptz,
 response jsonb NOT NULL,
 FOREIGN KEY(round_id,winner) REFERENCES candidates(round_id,id),
 CHECK((valid_votes<5 AND winner IS NULL AND write_deadline IS NULL AND proof IS NULL)
 OR (valid_votes>=5 AND winner IS NOT NULL AND write_deadline IS NOT NULL AND write_deadline=locked_at+interval '24 hours'))
);
CREATE TRIGGER round_tallies_immutable BEFORE UPDATE OR DELETE ON round_tallies
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Same protocol as bundle/host/playground/tie.js: uint32 network-order length
-- prefixes, UTF-8, and SHA-256. UUIDs use canonical lower-case representation.
CREATE FUNCTION tie_field(v bytea) RETURNS bytea LANGUAGE sql IMMUTABLE STRICT
 SET search_path=pg_catalog,playground,pg_temp AS $$ SELECT int4send(octet_length(v))||v $$;
CREATE FUNCTION tie_field(v text) RETURNS bytea LANGUAGE sql IMMUTABLE STRICT
 SET search_path=pg_catalog,playground,pg_temp AS $$ SELECT tie_field(convert_to(v,'UTF8')) $$;
-- RFC 2104 HMAC-SHA256 for exactly 32-byte keys using PostgreSQL built-in
-- sha256(bytea). Avoid extension installation or search-path dependencies.
CREATE FUNCTION tie_hmac(k bytea,m bytea) RETURNS bytea LANGUAGE plpgsql IMMUTABLE STRICT
 SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE i int; ip bytea:=decode(repeat('36',64),'hex'); op bytea:=decode(repeat('5c',64),'hex');
BEGIN
 IF octet_length(k)<>32 THEN RAISE EXCEPTION 'BAD_SECRET'; END IF;
 FOR i IN 0..31 LOOP
   ip:=set_byte(ip,i,get_byte(k,i)#54); op:=set_byte(op,i,get_byte(k,i)#92);
 END LOOP;
 RETURN sha256(op||sha256(ip||m));
END $$;

-- Freeze without classifying ballots or waiting for external risk review.
-- A late worker cannot admit late ballots; vote() checks database time.
CREATE FUNCTION freeze_ballots(p_round uuid) RETURNS jsonb LANGUAGE plpgsql
 SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE sid uuid; s stories%ROWTYPE; r rounds%ROWTYPE;
BEGIN
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 SELECT * INTO STRICT s FROM stories WHERE id=sid FOR UPDATE;
 SELECT * INTO STRICT r FROM rounds WHERE id=p_round AND story_id=sid FOR UPDATE;
 IF s.status NOT IN ('ACTIVE','WARNING') OR r.status NOT IN ('VOTING','TALLYING') THEN
   RAISE EXCEPTION 'ROUND_NOT_TALLYABLE'; END IF;
 IF clock_timestamp()<r.vote_close_at THEN RAISE EXCEPTION 'VOTE_NOT_DUE'; END IF;
 IF r.status='VOTING' THEN
   UPDATE rounds SET status='TALLYING',revision=revision+1 WHERE id=p_round RETURNING * INTO r;
   INSERT INTO outbox(event_key,kind,payload)
   VALUES('freeze:'||p_round,'BALLOTS_FROZEN',jsonb_build_object('roundId',p_round,'revision',r.revision));
 END IF;
 RETURN jsonb_build_object('roundId',p_round,'status',r.status,'revision',r.revision);
END $$;

-- A cancellation after final tally must retain exactly that reviewed snapshot.
-- New post-tally misconduct requires a separate audited incident/compensation
-- workflow (not yet implemented), never a second reward classification pass.
ALTER FUNCTION cancel_round(uuid,text,text,jsonb) RENAME TO cancel_round_unchecked;
CREATE FUNCTION cancel_round(p_round uuid,p_operator text,p_reason text,p_verdicts jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE sid uuid; final round_tallies%ROWTYPE;
BEGIN
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 PERFORM 1 FROM stories WHERE id=sid FOR UPDATE;
 PERFORM 1 FROM rounds WHERE id=p_round FOR UPDATE;
 SELECT * INTO final FROM round_tallies WHERE round_id=p_round;
 IF FOUND AND final.verdicts IS DISTINCT FROM p_verdicts THEN RAISE EXCEPTION 'TALLY_REVIEW_CONFLICT'; END IF;
 RETURN cancel_round_unchecked(p_round,p_operator,p_reason,p_verdicts);
END $$;

CREATE FUNCTION finalize_tally(p_round uuid,p_operator text,p_verdicts jsonb,p_reveal text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE sid uuid; r rounds%ROWTYPE; s stories%ROWTYPE; old round_tallies%ROWTYPE;
 v record; verdict jsonb; n int:=0; qualified int:=0;
 counts jsonb; compact_counts text; tally_hash text; max_votes int;
 ids uuid[]; tied_json text; winner uuid; proof jsonb;
 key_bytes bytea; prefix bytea; draw bytea; counter int; idx int; off int;
 num_tied int; lim int; chosen boolean:=false; locked timestamptz; deadline timestamptz;
 response jsonb; cancel_response jsonb;
 domain constant text:='dsh-music/playground/tie/v1';
BEGIN
 IF p_operator IS NULL OR char_length(btrim(p_operator)) NOT BETWEEN 1 AND 128
 OR p_verdicts IS NULL OR jsonb_typeof(p_verdicts)<>'object'
 OR p_reveal IS NULL OR p_reveal !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'BAD_TALLY_REQUEST'; END IF;
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 SELECT * INTO STRICT s FROM stories WHERE id=sid FOR UPDATE;
 SELECT * INTO STRICT r FROM rounds WHERE id=p_round AND story_id=sid FOR UPDATE;
 SELECT * INTO old FROM round_tallies WHERE round_id=p_round;
 IF FOUND THEN
   IF old.operator_ref IS DISTINCT FROM p_operator OR old.verdicts IS DISTINCT FROM p_verdicts
      OR old.reveal IS DISTINCT FROM p_reveal THEN RAISE EXCEPTION 'TALLY_CONFLICT'; END IF;
   RETURN old.response;
 END IF;
 PERFORM freeze_ballots(p_round);
 key_bytes:=decode(p_reveal,'hex');
 IF encode(sha256(tie_field(domain)||tie_field('commit'::text)||tie_field(p_round::text)||tie_field(key_bytes)),'hex')<>r.tie_commit
 THEN RAISE EXCEPTION 'BAD_TIE_COMMIT'; END IF;
 FOR v IN SELECT votes.*,candidates.status AS candidate_status FROM votes
 JOIN candidates ON candidates.round_id=votes.round_id AND candidates.id=votes.candidate_id
 WHERE votes.round_id=p_round ORDER BY votes.user_id LOOP
   n:=n+1; verdict:=p_verdicts->v.user_id::text;
   IF verdict IS NULL THEN RAISE EXCEPTION 'INCOMPLETE_VOTE_REVIEW'; END IF;
   IF jsonb_typeof(verdict) IS DISTINCT FROM 'object'
     OR jsonb_typeof(verdict->'valid') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'BAD_VOTE_REVIEW'; END IF;
   IF jsonb_typeof(verdict->'revision') IS DISTINCT FROM 'string'
     OR jsonb_typeof(verdict->'candidateId') IS DISTINCT FROM 'string'
     OR (verdict->>'revision') IS DISTINCT FROM v.revision::text
     OR (verdict->>'candidateId') IS DISTINCT FROM v.candidate_id::text THEN RAISE EXCEPTION 'STALE_VOTE_REVIEW'; END IF;
   IF (verdict->>'valid')::boolean THEN
     IF v.candidate_status<>'VALID' THEN RAISE EXCEPTION 'INVALID_REWARD_CANDIDATE'; END IF;
     qualified:=qualified+1;
   ELSE
     IF jsonb_typeof(verdict->'reason') IS DISTINCT FROM 'string'
       OR char_length(btrim(verdict->>'reason')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'BAD_VOTE_REVIEW'; END IF;
   END IF;
 END LOOP;
 IF n<>(SELECT count(*) FROM jsonb_object_keys(p_verdicts)) THEN RAISE EXCEPTION 'INCOMPLETE_VOTE_REVIEW'; END IF;
 -- All valid candidates appear, including zero-vote candidates. Compact JSON
 -- explicitly matches JS JSON.stringify([{id,votes},...]) byte for byte.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'votes',q.ct) ORDER BY q.id),'[]'::jsonb),
   '['||coalesce(string_agg(format('{"id":"%s","votes":%s}',q.id,q.ct),',' ORDER BY q.id),'')||']',
   max(q.ct)
 INTO counts,compact_counts,max_votes
 FROM (
   SELECT c.id,count(v.user_id)::int AS ct FROM candidates c
   LEFT JOIN votes v ON v.round_id=c.round_id AND v.candidate_id=c.id
      AND (p_verdicts->v.user_id::text->>'valid')::boolean
   WHERE c.round_id=p_round AND c.status='VALID' GROUP BY c.id
 ) q;
 tally_hash:=encode(sha256(tie_field(domain)||tie_field('tally'::text)||tie_field(compact_counts)),'hex');
 IF qualified<>(SELECT coalesce(sum((x->>'votes')::int),0) FROM jsonb_array_elements(counts) x)
 THEN RAISE EXCEPTION 'TALLY_INVARIANT'; END IF;
 locked:=clock_timestamp();
 IF qualified<5 THEN
   cancel_response:=cancel_round(p_round,p_operator,'INSUFFICIENT_VOTES',p_verdicts);
   response:=cancel_response||jsonb_build_object('counts',counts,'tallyHash',tally_hash,'reveal',p_reveal,'commit',r.tie_commit,'proof',NULL,'winner',NULL);
 ELSE
   SELECT array_agg((x->>'id')::uuid ORDER BY (x->>'id')::uuid)
   INTO ids FROM jsonb_array_elements(counts) x WHERE (x->>'votes')::int=max_votes;
   num_tied:=cardinality(ids);
   IF num_tied IS NULL OR num_tied<1 OR num_tied>10 THEN RAISE EXCEPTION 'TALLY_INVARIANT'; END IF;
   winner:=ids[1]; proof:=NULL;
   IF num_tied>1 THEN
     SELECT '['||string_agg('"'||i::text||'"',',' ORDER BY i)||']' INTO tied_json FROM unnest(ids) AS u(i);
     prefix:=tie_field(domain)||tie_field('draw'::text)||tie_field(p_round::text)||tie_field(tied_json)||tie_field(tally_hash);
     lim:=256-(256%num_tied);
     FOR counter IN 0..65535 LOOP
       draw:=tie_hmac(key_bytes,prefix||tie_field(counter::text));
       FOR off IN 0..31 LOOP
         IF get_byte(draw,off)<lim THEN
           idx:=get_byte(draw,off)%num_tied; winner:=ids[idx+1];
           proof:=jsonb_build_object('algorithm','ECHO-TIE-HMAC-SHA256-V1','tallyHash',tally_hash,
             'tiedIds',to_jsonb(ids),'counter',counter,'offset',off,'index',idx,'winner',winner);
           chosen:=true; EXIT;
         END IF;
       END LOOP;
       EXIT WHEN chosen;
     END LOOP;
     IF NOT chosen THEN RAISE EXCEPTION 'TIE_REJECTION_LIMIT'; END IF;
   END IF;
   -- All wallet locks sorted globally; no external calls within transaction.
   PERFORM 1 FROM wallets WHERE user_id IN (SELECT user_id FROM votes WHERE round_id=p_round) ORDER BY user_id FOR UPDATE;
   FOR v IN SELECT * FROM votes WHERE round_id=p_round ORDER BY user_id LOOP
     IF (p_verdicts->v.user_id::text->>'valid')::boolean THEN
       PERFORM grant_daily_echo(v.user_id,'VOTE_REWARD',p_round,v.received_at);
     END IF;
   END LOOP;
   locked:=clock_timestamp(); deadline:=locked+interval '24 hours';
   UPDATE rounds SET status='WINNER_LOCKED',revision=revision+1 WHERE id=p_round RETURNING * INTO r;
   UPDATE stories SET revision=revision+1 WHERE id=sid;
   response:=jsonb_build_object('roundId',p_round,'status',r.status,'revision',r.revision,
     'winner',winner,'counts',counts,'validVotes',qualified,'invalidVotes',n-qualified,
     'tallyHash',tally_hash,'reveal',p_reveal,'commit',r.tie_commit,'proof',proof,'writeDeadline',deadline);
   INSERT INTO outbox(event_key,kind,payload) VALUES('tally:'||p_round,'WINNER_LOCKED',response);
 END IF;
 INSERT INTO round_tallies(round_id,operator_ref,verdicts,reveal,tally_hash,counts,valid_votes,invalid_votes,winner,proof,locked_at,write_deadline,response)
 VALUES(p_round,p_operator,p_verdicts,p_reveal,tally_hash,counts,qualified,n-qualified,winner,proof,locked,deadline,response);
 RETURN response;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA playground FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA playground FROM PUBLIC;
COMMIT;
