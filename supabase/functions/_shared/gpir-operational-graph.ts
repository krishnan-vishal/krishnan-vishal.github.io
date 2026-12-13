import { Annotation, END, START, StateGraph } from "npm:@langchain/langgraph@1.7.5";
import type { createPublicationPipeline } from "../gpir-intelligence-publish/handler.mjs";
import "../../../assets/js/gpir-visual-contract.js";
import { selectComposition } from "../../../scripts/m44/visual-synthesis.mjs";

type Pipeline = ReturnType<typeof createPublicationPipeline>;
type Context = Exclude<Awaited<ReturnType<Pipeline["observe"]>>, Response>;
type Candidates = Exclude<Awaited<ReturnType<Pipeline["curate"]>>, Response>;
type Outcomes = Awaited<ReturnType<Pipeline["validateAndPublish"]>>;
type Editorial = Awaited<ReturnType<Pipeline["interpret"]>>;
type Scout = Awaited<ReturnType<Pipeline["scout"]>>;

const OperationalState = Annotation.Root({
  request: Annotation<Request>(),
  context: Annotation<Context | null>(),
  candidates: Annotation<Candidates | null>(),
  outcomes: Annotation<Outcomes | null>(),
  editorial: Annotation<Editorial | null>(),
  graphics: Annotation<ReturnType<typeof selectGraphicalIntelligence>>(),
  scout: Annotation<Scout>(),
  response: Annotation<Response | null>(),
  stages: Annotation<string[]>({
    reducer: (current, update) => [...current, ...update],
    default: () => []
  })
});

type VisualContract = {
  describe(input: unknown): { template: string; asset: string; evidenceType: string; version: string; basis: string };
};

type GraphicalCandidate = { id: string; [key: string]: unknown };
type GraphicalOutcome = {
  candidateId: string;
  decision: string;
  announcementId?: string | null;
  summary?: string;
};

function visualContract(): VisualContract {
  const contract = (globalThis as typeof globalThis & { GPIRVisualContract?: VisualContract }).GPIRVisualContract;
  if (!contract) throw new Error("GPIR_VISUAL_CONTRACT_UNAVAILABLE");
  return contract;
}

// Only successfully published, already-validated intelligence reaches the
// graphical evidence receipt. Interpret the persisted publication summary here.
// Rendering stays asynchronous and uses approved public readback.
export function selectGraphicalIntelligence(candidates: Candidates, outcomes: Outcomes) {
  const candidateList = candidates as unknown as GraphicalCandidate[];
  const outcomeList = outcomes as unknown as GraphicalOutcome[];
  const published = new Map<string, GraphicalOutcome>(outcomeList.filter(item => item.decision === "PUBLISHED")
    .map(item => [item.candidateId, item]));
  return candidateList.filter(candidate => published.has(candidate.id)).map(candidate => {
    const outcome = published.get(candidate.id)!;
    const synthesis = outcome.announcementId && outcome.summary ? selectComposition({
      status: "GPIR_CLASSIFIED", contentStatus: "SOURCE_VERIFIED",
      title: candidate.title, source: { name: "Verified publication source" }, summary: outcome.summary
    }) : null;
    return Object.freeze({
      ...(synthesis ? { analyticalKind: synthesis.kind } : {}),
      candidateId: candidate.id,
      announcementId: outcome.announcementId || null,
      ...visualContract().describe(candidate)
    });
  });
}

function receipt(response: Response, stages: string[]) {
  const headers = new Headers(response.headers);
  headers.set("x-gpir-orchestrator", "langgraph-oss-1.7.5");
  headers.set("x-gpir-operational-mode", "deterministic-no-llm");
  headers.set("x-gpir-graph-stages", stages.join(","));
  return new Response(response.body, { status: response.status, headers });
}

// LangGraph coordinates the existing deterministic publication path. It does
// not call a model, persist a second knowledge store or bypass any GPIR gate.
// The underlying handler remains authoritative for source verification,
// confidence thresholds, publication, Contentful/Payload evidence and archive
// lifecycle decisions.
export function createOperationalPublicationGraph(pipeline: Pipeline) {
  return new StateGraph(OperationalState)
    .addNode("observe", async state => {
      const result = await pipeline.observe(state.request);
      return result instanceof Response ? { response: result, stages: ["OBSERVE"] }
        : { context: result, stages: ["OBSERVE"] };
    })
    .addNode("curator", async state => {
      if (state.response || !state.context) return {};
      const result = await pipeline.curate(state.context);
      return result instanceof Response ? { response: result, stages: ["CURATE"] }
        : { candidates: result, stages: ["CURATE"] };
    })
    .addNode("validateAndPublish", async state => {
      if (state.response || !state.context || !state.candidates) return {};
      const outcomes = await pipeline.validateAndPublish(state.context, state.candidates);
      return { outcomes, stages: ["VALIDATE", "PUBLISH"] };
    })
    .addNode("interpret", async state => {
      if (state.response || !state.context) return {};
      // Neither path waits for the other's dependency. This also keeps the
      // publication lane within its existing scheduled request budget.
      const editorialCandidates: GraphicalCandidate[] = [];
      const editorialOutcomes: GraphicalOutcome[] = [];
      const [editorial, scout] = await Promise.all([
        pipeline.interpret(state.context, (candidate: GraphicalCandidate, outcome: GraphicalOutcome) => {
          editorialCandidates.push(candidate);
          editorialOutcomes.push(outcome);
        }),
        pipeline.scout(state.context)
      ]);
      const selections = [
        ...selectGraphicalIntelligence(state.candidates || [], state.outcomes || []),
        ...selectGraphicalIntelligence(editorialCandidates as unknown as Candidates, editorialOutcomes as unknown as Outcomes)
      ];
      const committedIds = new Set<string>();
      const graphics = selections.filter(selection => {
        const id = selection.announcementId;
        if (!id || committedIds.has(id)) return false;
        committedIds.add(id);
        return true;
      });
      return { editorial, scout, graphics,
        stages: scout ? ["INTERPRET_NO_LLM", "CLASSIFY_GRAPHICS", "SCOUT"]
          : ["INTERPRET_NO_LLM", "CLASSIFY_GRAPHICS"] };
    })
    .addNode("indexAndEvidence", async state => {
      if (state.response) return { response: receipt(state.response, state.stages) };
      if (!state.candidates || !state.outcomes || !state.editorial)
        throw new Error("GPIR_GRAPH_EVIDENCE_REQUIRED");
      const response = pipeline.evidence(state.candidates, state.outcomes, state.editorial, state.scout, state.graphics);
      return { response: receipt(response, [...state.stages, "INDEX", "EVIDENCE"]),
        stages: ["INDEX", "EVIDENCE"] };
    })
    .addEdge(START, "observe")
    .addEdge("observe", "curator")
    .addEdge("curator", "validateAndPublish")
    .addEdge("validateAndPublish", "interpret")
    .addEdge("interpret", "indexAndEvidence")
    .addEdge("indexAndEvidence", END)
    .compile();
}

export function createOperationalPublicationHandler(pipeline: Pipeline) {
  const graph = createOperationalPublicationGraph(pipeline);
  return async (request: Request) => {
    const result = await graph.invoke({ request, response: null, context: null, candidates: null,
      outcomes: null, editorial: null, graphics: [], scout: null, stages: [] });
    if (!(result.response instanceof Response))
      return new Response(JSON.stringify({ status: "ERROR", code: "ORCHESTRATION_RESPONSE_MISSING" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
      });
    return result.response;
  };
}
