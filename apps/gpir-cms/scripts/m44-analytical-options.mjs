// Vertical positions and links encode reading order, never measured magnitude.
export function analyticalOptions(analysis, width) {
  const labels = {
    chronology: 'Verified developments',
    relationship: 'Reported participants',
    comparison: 'Positions in the source',
    implication: 'Reported context and outcome'
  };
  const horizontal = width >= 520;
  return {
    animation: false,
    backgroundColor: '#0d1b2d',
    title: { text: labels[analysis.kind], left: 'center', top: 18, textStyle: { color: '#f0f6ff', fontSize: 15 } },
    grid: { left: horizontal ? '20%' : '35%', right: horizontal ? '20%' : '35%', top: 76, bottom: 42 },
    xAxis: { show: false, min: 0, max: 1 },
    yAxis: { show: false, min: 0, max: 1, inverse: true },
    series: [{
      type: 'graph', layout: 'none', roam: false, symbolSize: 21,
      coordinateSystem: 'cartesian2d',
      itemStyle: { color: '#62e1d1', borderColor: '#e3fbff', borderWidth: 2 },
      lineStyle: { color: '#6e9bb7', width: 3, opacity: 1 },
      label: { show: true, position: horizontal ? 'bottom' : 'right', distance: 12,
        color: '#f0f6ff', width: horizontal ? 148 : 104, overflow: 'truncate' },
      data: analysis.items.map((item, index) => ({
        id: String(index), name: item.label,
        value: horizontal ? [index / (analysis.items.length - 1), 0.45] : [0.5, index / (analysis.items.length - 1)]
      })),
      links: analysis.items.slice(1).map((_, index) => ({
        source: String(index), target: String(index + 1),
        symbol: ['none', ['chronology', 'implication'].includes(analysis.kind) ? 'arrow' : 'none']
      }))
    }]
  };
}
