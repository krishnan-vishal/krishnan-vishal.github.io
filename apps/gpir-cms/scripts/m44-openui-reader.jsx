import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createLibrary, defineComponent, Renderer } from '@openuidev/react-lang';
import { z } from 'zod/v4';
import { init, analyticalOptions } from './m44-analytical-renderer.mjs';

const analysisSchema = z.object({
  kind: z.enum(['chronology', 'relationship', 'comparison', 'implication']),
  title: z.string().min(1).max(500),
  source: z.string().min(1).max(200),
  sourceUrl: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value);
    return !url.username && !url.password;
  }),
  items: z.array(z.object({ label: z.string().min(1).max(160), text: z.string().max(2000).optional() })).min(2).max(3),
  caption: z.string().max(300).optional(),
  evidence: z.string().max(500).optional()
});

const EvidenceExplorer = defineComponent({
  name: 'EvidenceExplorer',
  description: 'Explore the explicitly sourced elements of a published intelligence item.',
  props: z.object({ evidenceJson: z.string().max(9000) }),
  component: ({ props }) => {
    const result = analysisSchema.safeParse(JSON.parse(props.evidenceJson));
    return result.success ? <Explorer analysis={result.data} /> : null;
  }
});
const library = createLibrary({ root: 'EvidenceExplorer', components: [EvidenceExplorer] });

function Explorer({ analysis }) {
  const host = useRef(null);
  const instance = useRef(null);
  const [selected, select] = useState(0);
  useEffect(() => {
    const element = host.current;
    if (!element?.clientWidth) return;
    const chart = init(element, null, { renderer: 'svg' });
    instance.current = chart;
    const update = () => {
      if (!element.clientWidth) return;
      chart.resize();
      chart.setOption(analyticalOptions(analysis, element.clientWidth));
    };
    update();
    chart.on('click', ({ dataType, dataIndex }) => { if (dataType === 'node') select(dataIndex); });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, [analysis]);
  useEffect(() => {
    instance.current?.dispatchAction({ type: 'downplay', seriesIndex: 0 });
    instance.current?.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: selected });
  }, [selected]);
  return <section aria-label={analysis.title}>
    <div ref={host} aria-hidden="true" style={{ width: '100%', height: '224px' }} />
    <div role="group" aria-label="Select an evidence item">
      {analysis.items.map((item, index) => <button type="button" key={index}
        aria-pressed={selected === index} onClick={() => select(index)}>{item.label}</button>)}
    </div>
    <p aria-live="polite">{analysis.items[selected].text || analysis.caption}</p>
    {analysis.evidence && <p>{analysis.evidence}</p>}
    <a href={analysis.sourceUrl} target="_blank" rel="noopener noreferrer">{analysis.source}</a>
  </section>;
}

export function mountReader(host, data) {
  const parsed = analysisSchema.safeParse(data);
  if (!parsed.success) return;
  const root = createRoot(host);
  // Only repository-owned component syntax is executable. Source content is a quoted argument.
  const argument = JSON.stringify(JSON.stringify(parsed.data));
  root.render(<Renderer library={library} response={`root = EvidenceExplorer(${argument})`} />);
  return () => root.unmount();
}
