-- Generated from assets/js/gpir-topic-intelligence.mjs; regenerate when aliases change.
-- Classification metadata only: does not grant publication confidence.
CREATE OR REPLACE FUNCTION public.gpir_assessment_topic_context(p_title text,p_summary text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $fn$
SELECT coalesce(jsonb_agg(topic->>'id' ORDER BY topic->>'id'),'[]'::jsonb)
FROM jsonb_array_elements($taxonomy$[{"id":"regulatory","aliases":["regulation","regulatory","central bank","policy","oversight","enforcement"]},{"id":"licences","aliases":["licence","license","licensing","authorisation","authorization","approval"]},{"id":"cross-border","aliases":["cross-border","cross border","correspondent","international payment"]},{"id":"real-time","aliases":["real-time","real time","instant payment","faster payment","rtp"]},{"id":"infrastructure","aliases":["payment infrastructure","payment rail","settlement","clearing","payment network","payments network"]},{"id":"remittances","aliases":["remittance","diaspora","money transfer"]},{"id":"wallets","aliases":["wallet","digital payment","mobile payment","embedded payment"]},{"id":"aml","aliases":["aml","cft","kyc","compliance","sanction","financial crime"]},{"id":"fraud","aliases":["fraud","cyber","breach","scam","identity theft"]},{"id":"cbdc","aliases":["cbdc","digital money","digital currency","tokenised deposit","tokenized deposit"]},{"id":"stablecoins","aliases":["stablecoin","digital asset","crypto","blockchain","tokenization","tokenisation"]},{"id":"deals","aliases":["partnership","partner with","memorandum","consortium","deal","acquisition","merger","investment"]},{"id":"payments","aliases":["payment services","payments industry","payment system","cashless payments","credit transfer"]},{"id":"fintech","aliases":["fintech","financial technology"]},{"id":"global-regional-fintech","aliases":["global fintech","regional fintech","fintech ecosystem"]},{"id":"pass","aliases":["pass platform","pass service"]},{"id":"taas","aliases":["treasury as a service","taas"]},{"id":"saas","aliases":["software as a service","saas"]},{"id":"caas","aliases":["compliance as a service","caas"]},{"id":"baas","aliases":["banking as a service","baas"]},{"id":"pobo","aliases":["payment on behalf of","payments on behalf of","pobo"]},{"id":"cobo","aliases":["collection on behalf of","collections on behalf of","cobo"]},{"id":"global-aggregators","aliases":["global aggregator","global payment aggregator"]},{"id":"regional-aggregators","aliases":["regional aggregator","regional payment aggregator"]},{"id":"payments-licensing","aliases":["payment institution licence","payment institution license","payments licensing","payment services licence","payment services license"]},{"id":"fintech-licensing","aliases":["fintech licence","fintech license","fintech licensing"]},{"id":"corporate-payments","aliases":["corporate payment","business payment","b2b payment"]},{"id":"diaspora-payments","aliases":["diaspora payment","diaspora remittance"]},{"id":"immigrant-payments","aliases":["immigrant payment","immigrant remittance"]},{"id":"migrant-movements","aliases":["international migration","migrant movement","migration corridor"]},{"id":"money-movements","aliases":["money movement","funds movement"]},{"id":"super-apps","aliases":["super app","super-app"]},{"id":"bnpl","aliases":["buy now pay later","bnpl"]},{"id":"apm","aliases":["alternative payment method","apm"]},{"id":"cards-money-movements","aliases":["card-based transfer","card to card","card payout","card payment"]},{"id":"payment-gateways","aliases":["payment gateway","payment gateways"]}]$taxonomy$::jsonb) topic
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(topic->'aliases') alias
WHERE strpos(' ' || regexp_replace(lower(left(coalesce(p_summary,''),12000)), '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || regexp_replace(lower(alias), '[^[:alnum:]]+', ' ', 'g') || ' ') > 0
 OR strpos(' ' || regexp_replace(lower(left(coalesce(p_summary,''),12000)), '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || regexp_replace(lower(alias), '[^[:alnum:]]+', ' ', 'g') || 's ') > 0)
$fn$;

CREATE OR REPLACE FUNCTION public.gpir_intelligence_assessment(p_title text, p_url text, p_summary text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog'
AS $g1$
WITH original AS (
 SELECT public.gpir_intelligence_assessment(p_title,p_url) AS assessment
), signals AS (
 SELECT assessment, public.gpir_intelligence_assessment(left(coalesce(p_summary,''),12000),'') AS contextual_assessment, lower(left(coalesce(p_summary,''),12000)) AS evidence,
 public.gpir_assessment_topic_context('',p_summary) AS evidence_topics
 FROM original
), contextual AS (
 SELECT *, (evidence ~ '\m(payments?|settlement|clearing|remittances?|money transfers?|payment rails?|banking|banks?|stablecoins?|tokeni[sz]ed deposits?|card networks?|card schemes?|merchant acquiring|fednow|sepa|upi|pix|financial institutions?)\M'
 OR evidence_topics ?| ARRAY['remittances','corporate-payments','payment-gateways','pobo','cobo','cards-money-movements','bnpl','payments-licensing','diaspora-payments','immigrant-payments']) AS financial_context
 FROM signals
), scoring AS (
 SELECT CASE WHEN financial_context AND length(btrim(evidence)) >= 70 AND (contextual_assessment->>'score')::int > (assessment->>'score')::int THEN contextual_assessment ELSE assessment END AS assessment, financial_context,
 CASE WHEN length(btrim(evidence)) < 70 OR NOT financial_context THEN 0
 WHEN evidence ~ '(launch|regulat|approv|deploy|integrat|rollout|licen|operat|transact|adopt|expand|partner|compliance|fraud|security|consultation|issuance|pilot)' THEN 20
 ELSE 10 END AS evidence_bonus FROM contextual
), final AS (
 SELECT assessment,evidence_bonus,financial_context,
 CASE WHEN NOT financial_context AND length(btrim(coalesce(p_summary,''))) >= 70 THEN least(94,(assessment->>'score')::int)
 ELSE least(100,((assessment->>'score')::int + evidence_bonus)) END AS final_score FROM scoring
)
SELECT assessment || jsonb_build_object(
 'score',final_score,
 'decision',CASE WHEN final_score>=60 THEN 'CANDIDATE' WHEN final_score>=30 THEN 'REVIEW' ELSE 'REJECT' END,
 'assessment_method','GOVERNED_CONTEXT_V3',
 'summary_evidence_bonus',evidence_bonus,
 'financial_context',financial_context,
 'taxonomy_version','GOVERNED_CONTEXT_V3',
 'governed_topic_ids',public.gpir_assessment_topic_context(p_title,p_summary)
) FROM final
$g1$;
