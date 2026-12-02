-- Phase B1: private PostgreSQL transactional core, not a deployed API.
-- Apply with the migration owner to an empty test database (PostgreSQL 16).
-- All calls below are trusted service-side calls; do not grant them to end users.
BEGIN;
CREATE SCHEMA playground;
REVOKE ALL ON SCHEMA playground FROM PUBLIC;
SET LOCAL search_path = playground, pg_catalog;
CREATE TABLE users (
 id uuid PRIMARY KEY, auth_provider text NOT NULL, auth_subject text NOT NULL,
 public_alias text NOT NULL CHECK(char_length(public_alias) BETWEEN 1 AND 80),
 eligible_at timestamptz, status text NOT NULL CHECK(status IN ('ACTIVE','SUSPENDED')),
 UNIQUE(auth_provider,auth_subject)
);
CREATE TABLE wallets (
 user_id uuid PRIMARY KEY REFERENCES users, available integer NOT NULL DEFAULT 0,
 held integer NOT NULL DEFAULT 0, version bigint NOT NULL DEFAULT 0,
 CHECK(available>=0 AND held>=0 AND available+held<=100)
);
CREATE TABLE wallet_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid NOT NULL REFERENCES wallets,
 event_key text NOT NULL UNIQUE, kind text NOT NULL,
 delta_available integer NOT NULL, delta_held integer NOT NULL,
 available_after integer NOT NULL, held_after integer NOT NULL,
 source_id uuid NOT NULL, rule_version integer NOT NULL CHECK(rule_version=1),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(available_after>=0 AND held_after>=0 AND available_after+held_after<=100),
 CHECK((kind='INIT' AND delta_available=25 AND delta_held=0)
    OR (kind='JOIN' AND delta_available=-5 AND delta_held=0)
    OR (kind='HOLD' AND delta_available=-12 AND delta_held=12)
    OR (kind='SETTLE' AND delta_available=8 AND delta_held=-12)
    OR (kind='RELEASE' AND delta_available=12 AND delta_held=-12)
    OR (kind='PENALTY' AND delta_available BETWEEN 0 AND 12 AND delta_held=-12)
    OR (kind IN ('RATING_REWARD','VOTE_REWARD') AND delta_available IN (0,1) AND delta_held=0))
);
CREATE TABLE stories (
 id uuid PRIMARY KEY, slug text NOT NULL UNIQUE, title text NOT NULL,
 status text NOT NULL CHECK(status IN ('DRAFT','ACTIVE','WARNING','PAUSED','ENDING','SEALED','INCOMPLETE')),
 competitive_count integer NOT NULL DEFAULT 0 CHECK(competitive_count>=0),
 revision bigint NOT NULL DEFAULT 0, config_version integer NOT NULL DEFAULT 1 CHECK(config_version=1)
);
CREATE TABLE memberships (
 story_id uuid NOT NULL REFERENCES stories, user_id uuid NOT NULL REFERENCES users,
 joined_at timestamptz NOT NULL, last_win_count integer CHECK(last_win_count>=1),
 PRIMARY KEY(story_id,user_id)
);
CREATE TABLE songs (
 id uuid PRIMARY KEY, mb_recording_id uuid NOT NULL UNIQUE, isrc text,
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 200),
 artist text NOT NULL CHECK(char_length(artist) BETWEEN 1 AND 200),
 verified_at timestamptz NOT NULL, approved boolean NOT NULL DEFAULT false
);
CREATE TABLE rounds (
 id uuid PRIMARY KEY, story_id uuid NOT NULL REFERENCES stories,
 target_chapter integer NOT NULL CHECK(target_chapter>=2), attempt integer NOT NULL CHECK(attempt>=1),
 status text NOT NULL CHECK(status IN ('SCHEDULED','NOMINATING','VOTING','TALLYING','WINNER_LOCKED','WRITING','REVIEWING','READY_TO_PUBLISH','PUBLISHED','CANCELLED')),
 nomination_open_at timestamptz NOT NULL, nomination_close_at timestamptz NOT NULL,
 vote_open_at timestamptz NOT NULL, vote_close_at timestamptz NOT NULL,
 config_version integer NOT NULL DEFAULT 1 CHECK(config_version=1),
 slots_used integer NOT NULL DEFAULT 0 CHECK(slots_used BETWEEN 0 AND 10),
 revision bigint NOT NULL DEFAULT 0,
 tie_commit text NOT NULL CHECK(tie_commit ~ '^[0-9a-f]{64}$'),
 UNIQUE(story_id,target_chapter,attempt),
 CHECK(nomination_close_at=nomination_open_at+interval '30 minutes' AND
       vote_open_at=nomination_close_at AND vote_close_at=vote_open_at+interval '2 hours')
);
CREATE UNIQUE INDEX one_active_round ON rounds(story_id) WHERE status NOT IN ('PUBLISHED','CANCELLED');
CREATE TABLE candidates (
 id uuid PRIMARY KEY, round_id uuid NOT NULL REFERENCES rounds,
 user_id uuid NOT NULL REFERENCES users, song_id uuid NOT NULL REFERENCES songs,
 slot_no integer NOT NULL CHECK(slot_no BETWEEN 1 AND 10),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 100),
 accepted_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'VALID' CHECK(status IN ('VALID','DISQUALIFIED')),
 UNIQUE(round_id,user_id), UNIQUE(round_id,song_id), UNIQUE(round_id,slot_no), UNIQUE(round_id,id)
);
CREATE TABLE votes (
 round_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users, candidate_id uuid NOT NULL,
 received_at timestamptz NOT NULL, revision bigint NOT NULL DEFAULT 1 CHECK(revision>=1),
 PRIMARY KEY(round_id,user_id), FOREIGN KEY(round_id,candidate_id) REFERENCES candidates(round_id,id)
);
CREATE TABLE vote_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, round_id uuid NOT NULL, user_id uuid NOT NULL,
 candidate_id uuid NOT NULL, received_at timestamptz NOT NULL, revision bigint NOT NULL,
 FOREIGN KEY(round_id,candidate_id) REFERENCES candidates(round_id,id), FOREIGN KEY(user_id) REFERENCES users,
 UNIQUE(round_id,user_id,revision)
);
-- Minimal used-recording registry. Full chapter/playlist publication is a later migration.
CREATE TABLE used_recordings (
 story_id uuid NOT NULL REFERENCES stories, song_id uuid NOT NULL REFERENCES songs,
 PRIMARY KEY(story_id,song_id)
);
CREATE TABLE idempotency_keys (
 actor uuid NOT NULL REFERENCES users, route text NOT NULL, key text NOT NULL CHECK(key ~ '^[A-Za-z0-9:_-]{1,128}$'),
 request jsonb NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor,route,key)
);
CREATE TABLE outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_key text NOT NULL UNIQUE,
 kind text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 delivered_at timestamptz
);
CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
BEGIN RAISE EXCEPTION 'APPEND_ONLY'; END $$;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON wallet_ledger FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER vote_audit_immutable BEFORE UPDATE OR DELETE ON vote_audit FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Caller obtains story/round locks first, then wallet. Duplicate permanent keys
-- are rejected rather than applied twice. A failure rolls the entire call back.
CREATE FUNCTION apply_echo(p_user uuid,p_key text,p_kind text,p_da int,p_dh int,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE w wallets%ROWTYPE;
BEGIN
 SELECT * INTO STRICT w FROM wallets WHERE user_id=p_user FOR UPDATE;
 IF w.available+p_da<0 OR w.held+p_dh<0 OR w.available+p_da+w.held+p_dh>100 THEN
   RAISE EXCEPTION 'INSUFFICIENT_ECHO_OR_CAP';
 END IF;
 UPDATE wallets SET available=available+p_da,held=held+p_dh,version=version+1
 WHERE user_id=p_user RETURNING * INTO w;
 INSERT INTO wallet_ledger(user_id,event_key,kind,delta_available,delta_held,available_after,held_after,source_id,rule_version)
 VALUES(p_user,p_key,p_kind,p_da,p_dh,w.available,w.held,p_source,1);
 RETURN jsonb_build_object('available',w.available,'held',w.held,'total',w.available+w.held);
END $$;
CREATE FUNCTION initialize_wallet(p_user uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
BEGIN
 INSERT INTO wallets(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 IF FOUND THEN PERFORM apply_echo(p_user,'init:'||p_user,'INIT',25,0,p_user); END IF;
END $$;
CREATE FUNCTION require_eligible(p_user uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE u users%ROWTYPE;
BEGIN
 SELECT * INTO u FROM users WHERE id=p_user FOR SHARE;
 IF NOT FOUND OR u.status<>'ACTIVE' OR u.eligible_at IS NULL OR u.eligible_at>clock_timestamp() THEN
  RAISE EXCEPTION 'NOT_ELIGIBLE';
 END IF;
END $$;
CREATE FUNCTION replay_response(p_actor uuid,p_route text,p_key text,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE x idempotency_keys%ROWTYPE;
BEGIN
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9:_-]{1,128}$' THEN RAISE EXCEPTION 'BAD_KEY'; END IF;
 SELECT * INTO x FROM idempotency_keys WHERE actor=p_actor AND route=p_route AND key=p_key;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF x.request IS DISTINCT FROM p_request THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
 RETURN x.response;
END $$;
CREATE FUNCTION join_story(p_user uuid,p_story uuid,p_key text,p_config int)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE s stories%ROWTYPE; req jsonb:=jsonb_build_object('configVersion',p_config);
 route text:='join:'||p_story; response jsonb; w jsonb;
BEGIN
 SELECT * INTO STRICT s FROM stories WHERE id=p_story FOR UPDATE;
 PERFORM require_eligible(p_user);
 response:=replay_response(p_user,route,p_key,req);
 IF response IS NOT NULL THEN RETURN response; END IF;
 IF s.status NOT IN ('ACTIVE','WARNING') THEN RAISE EXCEPTION 'STORY_NOT_ACTIVE'; END IF;
 IF p_config IS DISTINCT FROM s.config_version THEN RAISE EXCEPTION 'RULE_VERSION_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM memberships WHERE story_id=p_story AND user_id=p_user) THEN RAISE EXCEPTION 'ALREADY_JOINED'; END IF;
 w:=apply_echo(p_user,'join:'||p_story||':'||p_user,'JOIN',-5,0,p_story);
 INSERT INTO memberships(story_id,user_id,joined_at) VALUES(p_story,p_user,clock_timestamp());
 response:=jsonb_build_object('joined',true,'wallet',w);
 INSERT INTO idempotency_keys(actor,route,key,request,response) VALUES(p_user,route,p_key,req,response);
 RETURN response;
END $$;
CREATE FUNCTION nominate(p_user uuid,p_round uuid,p_key text,p_song uuid,p_reason text,p_config int)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE s stories%ROWTYPE; r rounds%ROWTYPE; m memberships%ROWTYPE; song songs%ROWTYPE; w wallets%ROWTYPE;
 sid uuid; cid uuid; t timestamptz; slot int; wallet jsonb; result jsonb;
 req jsonb:=jsonb_build_object('songId',p_song,'reason',p_reason,'configVersion',p_config); route text:='nominate:'||p_round;
BEGIN
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 SELECT * INTO STRICT s FROM stories WHERE id=sid FOR UPDATE;
 SELECT * INTO STRICT r FROM rounds WHERE id=p_round AND story_id=sid FOR UPDATE;
 PERFORM require_eligible(p_user);
 result:=replay_response(p_user,route,p_key,req);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF s.status NOT IN ('ACTIVE','WARNING') OR r.status<>'NOMINATING' THEN RAISE EXCEPTION 'WINDOW_CLOSED'; END IF;
 IF p_config IS DISTINCT FROM r.config_version THEN RAISE EXCEPTION 'RULE_VERSION_CHANGED'; END IF;
 IF r.slots_used>=10 THEN RAISE EXCEPTION 'ROUND_FULL'; END IF;
 SELECT * INTO m FROM memberships WHERE story_id=sid AND user_id=p_user;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_MEMBER'; END IF;
 IF m.last_win_count IS NOT NULL AND s.competitive_count-m.last_win_count<3 THEN RAISE EXCEPTION 'COOLDOWN'; END IF;
 IF EXISTS(SELECT 1 FROM candidates WHERE round_id=p_round AND user_id=p_user) THEN RAISE EXCEPTION 'ALREADY_NOMINATED'; END IF;
 IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'BAD_REASON'; END IF;
 SELECT * INTO song FROM songs WHERE id=p_song AND approved FOR SHARE;
 IF NOT FOUND OR song.verified_at>clock_timestamp() THEN RAISE EXCEPTION 'SONG_UNVERIFIED'; END IF;
 IF EXISTS(SELECT 1 FROM used_recordings WHERE story_id=sid AND song_id=p_song)
 OR EXISTS(SELECT 1 FROM candidates WHERE round_id=p_round AND song_id=p_song) THEN RAISE EXCEPTION 'DUPLICATE_SONG'; END IF;
 SELECT * INTO STRICT w FROM wallets WHERE user_id=p_user FOR UPDATE;
 -- Read actual DB time AFTER contended locks, not transaction start time.
 t:=clock_timestamp();
 IF t<r.nomination_open_at OR t>=r.nomination_close_at THEN RAISE EXCEPTION 'WINDOW_CLOSED'; END IF;
 IF w.available<12 THEN RAISE EXCEPTION 'INSUFFICIENT_ECHO'; END IF;
 cid:=gen_random_uuid(); slot:=r.slots_used+1;
 INSERT INTO candidates(id,round_id,user_id,song_id,slot_no,reason,accepted_at)
 VALUES(cid,p_round,p_user,p_song,slot,btrim(p_reason),t);
 wallet:=apply_echo(p_user,'hold:'||cid,'HOLD',-12,12,cid);
 UPDATE rounds SET slots_used=slot,revision=revision+1 WHERE id=p_round RETURNING * INTO r;
 INSERT INTO outbox(event_key,kind,payload) VALUES('candidate:'||cid,'CANDIDATE_ACCEPTED',jsonb_build_object('roundId',p_round,'revision',r.revision));
 result:=jsonb_build_object('candidateId',cid,'slotNo',slot,'wallet',wallet,'roundRevision',r.revision);
 INSERT INTO idempotency_keys(actor,route,key,request,response) VALUES(p_user,route,p_key,req,result);
 RETURN result;
END $$;
CREATE FUNCTION vote(p_user uuid,p_round uuid,p_key text,p_candidate uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE s stories%ROWTYPE; r rounds%ROWTYPE; v votes%ROWTYPE; sid uuid; t timestamptz; result jsonb;
 req jsonb:=jsonb_build_object('candidateId',p_candidate); route text:='vote:'||p_round;
BEGIN
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 SELECT * INTO STRICT s FROM stories WHERE id=sid FOR UPDATE;
 SELECT * INTO STRICT r FROM rounds WHERE id=p_round AND story_id=sid FOR UPDATE;
 PERFORM require_eligible(p_user);
 result:=replay_response(p_user,route,p_key,req);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF s.status NOT IN ('ACTIVE','WARNING') OR r.status<>'VOTING' THEN RAISE EXCEPTION 'WINDOW_CLOSED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM memberships WHERE story_id=sid AND user_id=p_user) THEN RAISE EXCEPTION 'NOT_MEMBER'; END IF;
 IF NOT EXISTS(SELECT 1 FROM candidates WHERE round_id=p_round AND id=p_candidate AND status='VALID') THEN RAISE EXCEPTION 'INVALID_CANDIDATE'; END IF;
 t:=clock_timestamp();
 IF t<r.vote_open_at OR t>=r.vote_close_at THEN RAISE EXCEPTION 'WINDOW_CLOSED'; END IF;
 INSERT INTO votes(round_id,user_id,candidate_id,received_at) VALUES(p_round,p_user,p_candidate,t)
 ON CONFLICT(round_id,user_id) DO UPDATE SET candidate_id=EXCLUDED.candidate_id,received_at=EXCLUDED.received_at,revision=votes.revision+1
 RETURNING * INTO v;
 INSERT INTO vote_audit(round_id,user_id,candidate_id,received_at,revision)
 VALUES(p_round,p_user,p_candidate,t,v.revision);
 -- No live counts, other voters, or rewards until final qualification/tally.
 result:=jsonb_build_object('candidateId',v.candidate_id,'revision',v.revision);
 INSERT INTO idempotency_keys(actor,route,key,request,response) VALUES(p_user,route,p_key,req,result);
 RETURN result;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA playground FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA playground FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA playground FROM PUBLIC;
COMMIT;
