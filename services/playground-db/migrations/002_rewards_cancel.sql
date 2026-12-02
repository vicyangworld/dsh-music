-- B2a: reviewed cancellation and daily Echo claims. Private service-side SQL.
-- No caller-facing authorization, normal publication or automatic tally in this migration.
BEGIN;
SET LOCAL search_path=playground,pg_catalog;
CREATE TABLE reward_actions (
 user_id uuid NOT NULL REFERENCES wallets,
 kind text NOT NULL CHECK(kind IN ('VOTE_REWARD','RATING_REWARD')),
 source_id uuid NOT NULL,
 behavior_at timestamptz NOT NULL,
 reward_day date NOT NULL,
 amount int NOT NULL CHECK(amount BETWEEN 0 AND 1),
 PRIMARY KEY(user_id,kind,source_id),
 CHECK(reward_day=(behavior_at AT TIME ZONE 'Asia/Shanghai')::date)
);
CREATE TRIGGER reward_actions_immutable BEFORE UPDATE OR DELETE ON reward_actions
 FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TABLE round_cancellations (
 round_id uuid PRIMARY KEY REFERENCES rounds,
 operator_ref text NOT NULL CHECK(char_length(btrim(operator_ref)) BETWEEN 1 AND 128),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 500),
 verdicts jsonb NOT NULL CHECK(jsonb_typeof(verdicts)='object'),
 response jsonb NOT NULL,
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER round_cancellations_immutable BEFORE UPDATE OR DELETE ON round_cancellations
 FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Trusted workers invoke ONLY for final, qualified actions. Timestamp comes
-- from the authoritative ballot/rating, not the client or settlement clock.
-- Same action cannot migrate to another reward day. Full-cap claims are
-- permanent zero-amount ledger entries, not pending credits.
CREATE FUNCTION grant_daily_echo(p_user uuid,p_kind text,p_source uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE w wallets%ROWTYPE; prior reward_actions%ROWTYPE; d date; k text; amt int;
BEGIN
 IF p_user IS NULL OR p_kind IS NULL OR p_kind NOT IN ('VOTE_REWARD','RATING_REWARD')
    OR p_source IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_at>clock_timestamp() THEN
   RAISE EXCEPTION 'BAD_REWARD_ACTION';
 END IF;
 SELECT * INTO STRICT w FROM wallets WHERE user_id=p_user FOR UPDATE;
 d:=(p_at AT TIME ZONE 'Asia/Shanghai')::date;
 SELECT * INTO prior FROM reward_actions WHERE user_id=p_user AND kind=p_kind AND source_id=p_source;
 IF FOUND THEN
   IF prior.behavior_at IS DISTINCT FROM p_at THEN RAISE EXCEPTION 'REWARD_ACTION_CONFLICT'; END IF;
   RETURN jsonb_build_object('amount',prior.amount,'rewardDay',to_char(d,'YYYY-MM-DD'),'replayed',true);
 END IF;
 k:=(CASE p_kind WHEN 'VOTE_REWARD' THEN 'vote:' ELSE 'rating:' END)||p_user||':'||to_char(d,'YYYY-MM-DD');
 amt:=0;
 -- The wallet lock serializes all claims for this user even across stories.
 IF NOT EXISTS(SELECT 1 FROM wallet_ledger WHERE event_key=k) THEN
   amt:=least(1,100-w.available-w.held);
   PERFORM apply_echo(p_user,k,p_kind,amt,0,p_source);
 END IF;
 INSERT INTO reward_actions(user_id,kind,source_id,behavior_at,reward_day,amount)
 VALUES(p_user,p_kind,p_source,p_at,d,amt);
 RETURN jsonb_build_object('amount',amt,'rewardDay',to_char(d,'YYYY-MM-DD'),'replayed',false);
END $$;

-- Review payload: object keyed by canonical voter UUID, each value contains
-- valid:boolean, revision (decimal string), candidateId (UUID string) and, for
-- invalid votes, a non-empty reason. Every final
-- ballot must be classified explicitly. This is an internal operator action,
-- not a public API. Risk policy and authorization remain separate gates.
CREATE FUNCTION cancel_round(p_round uuid,p_operator text,p_reason text,p_verdicts jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,playground,pg_temp AS $$
DECLARE sid uuid; r rounds%ROWTYPE; old round_cancellations%ROWTYPE;
 v record; c record; verdict jsonb; n int:=0; refunded int:=0; valid_count int:=0; result jsonb;
BEGIN
 IF p_operator IS NULL OR char_length(btrim(p_operator)) NOT BETWEEN 1 AND 128
 OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 500
 OR p_verdicts IS NULL OR jsonb_typeof(p_verdicts)<>'object' THEN RAISE EXCEPTION 'BAD_CANCELLATION'; END IF;
 SELECT story_id INTO STRICT sid FROM rounds WHERE id=p_round;
 PERFORM 1 FROM stories WHERE id=sid FOR UPDATE;
 SELECT * INTO STRICT r FROM rounds WHERE id=p_round AND story_id=sid FOR UPDATE;
 SELECT * INTO old FROM round_cancellations WHERE round_id=p_round;
 IF FOUND THEN
   IF old.operator_ref IS DISTINCT FROM p_operator OR old.reason IS DISTINCT FROM p_reason
     OR old.verdicts IS DISTINCT FROM p_verdicts THEN RAISE EXCEPTION 'CANCELLATION_CONFLICT'; END IF;
   RETURN old.response;
 END IF;
 IF r.status IN ('PUBLISHED','CANCELLED') THEN RAISE EXCEPTION 'ROUND_TERMINAL'; END IF;
 -- All vote writes also lock this round. Final ballots cannot change during review.
 FOR v IN SELECT votes.*,candidates.status AS candidate_status FROM votes
 JOIN candidates ON candidates.round_id=votes.round_id AND candidates.id=votes.candidate_id
 WHERE votes.round_id=p_round ORDER BY votes.user_id LOOP
   n:=n+1;
   verdict:=p_verdicts->v.user_id::text;
   IF verdict IS NULL THEN RAISE EXCEPTION 'INCOMPLETE_VOTE_REVIEW'; END IF;
   IF jsonb_typeof(verdict) IS DISTINCT FROM 'object'
     OR jsonb_typeof(verdict->'valid') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'BAD_VOTE_REVIEW'; END IF;
   IF jsonb_typeof(verdict->'revision') IS DISTINCT FROM 'string'
     OR jsonb_typeof(verdict->'candidateId') IS DISTINCT FROM 'string'
     OR (verdict->>'revision') IS DISTINCT FROM v.revision::text
     OR (verdict->>'candidateId') IS DISTINCT FROM v.candidate_id::text THEN
     RAISE EXCEPTION 'STALE_VOTE_REVIEW'; END IF;
   IF (verdict->>'valid')::boolean THEN
     IF v.candidate_status<>'VALID' THEN RAISE EXCEPTION 'INVALID_REWARD_CANDIDATE'; END IF;
     valid_count:=valid_count+1;
   ELSE
     IF jsonb_typeof(verdict->'reason') IS DISTINCT FROM 'string'
       OR char_length(btrim(verdict->>'reason')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'BAD_VOTE_REVIEW'; END IF;
   END IF;
 END LOOP;
 IF n<>(SELECT count(*) FROM jsonb_object_keys(p_verdicts)) THEN RAISE EXCEPTION 'INCOMPLETE_VOTE_REVIEW'; END IF;
 -- Lock every affected wallet in a global order before any money moves.
 PERFORM 1 FROM wallets WHERE user_id IN (
   SELECT user_id FROM candidates WHERE round_id=p_round
   UNION SELECT user_id FROM votes WHERE round_id=p_round
 ) ORDER BY user_id FOR UPDATE;
 -- Preserve already resolved penalties; do not issue another terminal event.
 -- A disqualified candidate without an audited resolution is inconsistent:
 -- abort rather than silently refund a potentially penalized hold.
 FOR c IN SELECT * FROM candidates WHERE round_id=p_round ORDER BY user_id LOOP
   IF EXISTS(SELECT 1 FROM wallet_ledger WHERE event_key='resolve:'||c.id) THEN
     CONTINUE;
   END IF;
   IF c.status<>'VALID' THEN RAISE EXCEPTION 'UNRESOLVED_DISQUALIFICATION'; END IF;
   IF NOT EXISTS(SELECT 1 FROM wallet_ledger WHERE event_key='hold:'||c.id AND kind='HOLD'
       AND user_id=c.user_id AND source_id=c.id) THEN RAISE EXCEPTION 'MISSING_CANDIDATE_HOLD'; END IF;
   PERFORM apply_echo(c.user_id,'resolve:'||c.id,'RELEASE',12,-12,c.id);
   refunded:=refunded+1;
 END LOOP;
 FOR v IN SELECT * FROM votes WHERE round_id=p_round ORDER BY user_id LOOP
   IF (p_verdicts->v.user_id::text->>'valid')::boolean THEN
     PERFORM grant_daily_echo(v.user_id,'VOTE_REWARD',p_round,v.received_at);
   END IF;
 END LOOP;
 UPDATE rounds SET status='CANCELLED',revision=revision+1 WHERE id=p_round RETURNING * INTO r;
 UPDATE stories SET revision=revision+1 WHERE id=sid;
 result:=jsonb_build_object('roundId',p_round,'status','CANCELLED','refunded',refunded,
   'validVotes',valid_count,'invalidVotes',n-valid_count,'revision',r.revision);
 INSERT INTO round_cancellations(round_id,operator_ref,reason,verdicts,response)
 VALUES(p_round,p_operator,p_reason,p_verdicts,result);
 INSERT INTO outbox(event_key,kind,payload) VALUES('cancel:'||p_round,'ROUND_CANCELLED',result);
 RETURN result;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA playground FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA playground FROM PUBLIC;
COMMIT;
