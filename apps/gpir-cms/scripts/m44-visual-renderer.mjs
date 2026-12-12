import '../../../assets/js/gpir-visual-contract.js';
import { init, use } from 'echarts/core';
import { GraphicComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { renderAnalyticalSvg } from './m44-analytical-renderer.mjs';
import { selectComposition } from './m44-visual-composition.mjs';

use([GraphicComponent, SVGRenderer]);

export function visualTheme(context = '') {
  return globalThis.GPIRVisualContract.selectTemplate(context);
}

function render(width, height, graphic) {
  const chart = init(null, null, {
    renderer: 'svg',
    ssr: true,
    width,
    height
  });

  try {
    chart.setOption({
      animation: false,
      backgroundColor: '#10243e',
      graphic
    });

    return chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
}

function text(value, x, y, width, size, color) {
  return {
    type: 'text',
    x,
    y,
    silent: true,
    style: {
      text: value,
      width,
      overflow: 'break',
      fontSize: size,
      lineHeight: Math.ceil(size * 1.4),
      fontFamily: 'Arial, sans-serif',
      fill: color
    }
  };
}

function rect(x, y, width, height, fill, stroke) {
  return {
    type: 'rect',
    silent: true,
    shape: { x, y, width, height, r: 10 },
    style: { fill, stroke, lineWidth: 1 }
  };
}

export async function renderEditorialFramework(p) {
  if (
    p?.status !== 'APPROVED_PUBLIC_BLOG' ||
    p.accessClass !== 'PUBLIC'
  ) {
    throw Error('BLOG_PUBLIC_APPROVAL_REQUIRED');
  }

  const v = p.visualFramework;

  if (
    !v ||
    typeof v.title !== 'string' ||
    v.title.length > 110 ||
    !Array.isArray(v.nodes) ||
    v.nodes.length < 2 ||
    v.nodes.length > 6 ||
    v.nodes.some(n =>
      typeof n.heading !== 'string' ||
      n.heading.length > 55 ||
      typeof n.text !== 'string' ||
      n.text.length > 180
    )
  ) {
    throw Error('BLOG_VISUAL_FRAMEWORK_INVALID');
  }

  const gold = '#e8c789';
  const rows = Math.ceil(v.nodes.length / 2);
  const height = 220 + rows * 260;

  const graphic = [
    text('GPIR INSIGHTS / EDITORIAL INTELLIGENCE',
      32, 24, 896, 16, gold),
    text(v.title, 32, 60, 896, 30, '#ffffff')
  ];

  v.nodes.forEach((n, i) => {
    const x = 32 + (i % 2) * 456;
    const y = 160 + Math.floor(i / 2) * 260;

    graphic.push(
      rect(x, y, 440, 240, '#f8f7f2', gold),
      text(String(i + 1).padStart(2, '0'),
        x + 18, y + 16, 404, 16, '#93702f'),
      text(n.heading,
        x + 18, y + 48, 404, 23, '#10243e'),
      text(n.text,
        x + 18, y + 116, 404, 18, '#263d52')
    );
  });

  graphic.push(text(
    'Conceptual editorial framework - not measured performance',
    32, height - 35, 896, 14, gold
  ));

  return render(960, height, graphic);
}

export async function renderVisualTemplate(context) {
  const labels = {
    risk: ['Risk', 'Controls', 'Resilience'],
    regulation: ['Authority', 'Policy', 'Implementation'],
    currency: ['Issuance', 'Transfer', 'Settlement'],
    commercial: ['Business', 'Payment', 'Beneficiary'],
    network: ['Origin', 'Payment rail', 'Destination']
  }[visualTheme(context)];

  const graphic = [
    text('GPIR / CONCEPTUAL INTELLIGENCE',
      20, 15, 440, 14, '#e8c789')
  ];

  labels.forEach((label, i) => {
    const x = 20 + i * 148;
    graphic.push(
      rect(x, 48, 138, 70, '#243d55', '#e8c789'),
      text(label, x + 10, 72, 118, 14, '#ffffff')
    );
  });

  graphic.push(text(
    'Illustrative framework - not a verified transaction flow',
    20, 140, 440, 12, '#e8c789'
  ));

  return render(480, 180, graphic);
}

export async function renderPublishedIntelligence(record) {
  if (
    record?.status !== 'GPIR_CLASSIFIED' ||
    (record.publicationStatus != null &&
      record.publicationStatus !== 'approved') ||
    !['CONTENT_VERIFIED', 'SOURCE_VERIFIED']
      .includes(record.contentStatus) ||
    record.dataClass ||
    !globalThis.GPIRVisualContract.recordKey(record)
  ) {
    throw Error('PUBLIC_INTELLIGENCE_APPROVAL_REQUIRED');
  }

  const composition = selectComposition(record);
  if (!composition) throw Error('NO_ANALYTICAL_COMPOSITION');

  return renderAnalyticalSvg(composition);
}