export type VisualTemplate = 'risk' | 'regulation' | 'currency' | 'commercial' | 'network';

export type ApprovedVisualFont = {
  name: string;
  data: ArrayBuffer | Uint8Array;
  weight?: number;
  style?: 'normal' | 'italic';
};

export function visualTheme(context?: unknown): VisualTemplate;

export function renderVisualTemplate(
  context: unknown,
  fonts?: readonly ApprovedVisualFont[]
): Promise<string>;

export function renderEditorialFramework(publication: unknown, fonts?: readonly ApprovedVisualFont[]): Promise<string>;

export function renderPublishedIntelligence(record: unknown, fonts?: readonly ApprovedVisualFont[]): Promise<string>;
