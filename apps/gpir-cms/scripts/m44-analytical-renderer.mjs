import { init, use } from 'echarts/core';
import { GraphChart } from 'echarts/charts';
import { GridComponent, TitleComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { analyticalOptions } from './m44-analytical-options.mjs';

use([GraphChart, GridComponent, TitleComponent, SVGRenderer]);

export { init, analyticalOptions };

export function renderAnalyticalSvg(analysis) {
  const chart = init(null, null, { renderer: 'svg', ssr: true, width: 720, height: 224 });
  try {
    chart.setOption(analyticalOptions(analysis, 720));
    return chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
}
