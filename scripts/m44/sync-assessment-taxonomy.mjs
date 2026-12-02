import { TOPIC_TAXONOMY } from '../../assets/js/gpir-topic-intelligence.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
const file = new URL('./assessment-topic-context.sql', import.meta.url);
const original = readFileSync(file, 'utf8');
const topics = TOPIC_TAXONOMY.map(({id, aliases}) => ({id, aliases}));
if (new Set(topics.map(t=>t.id)).size !== topics.length || topics.some(t=>!t.id || !Array.isArray(t.aliases) || t.aliases.some(a=>typeof a!=='string'||!a.trim()))) throw Error('Invalid governed taxonomy');
const json = JSON.stringify(topics);
if (json.includes('$taxonomy$')) throw Error('Invalid SQL delimiter');
const pattern = /\$taxonomy\$[\s\S]*?\$taxonomy\$/g;
if ([...original.matchAll(pattern)].length !== 1) throw Error('Missing unique taxonomy marker');
const generated = original.replace(pattern, () => '$taxonomy$'+json+'$taxonomy$');
if (process.argv.includes('--check')) {
  if (generated !== original) throw Error('Assessment taxonomy drift: run node scripts/m44/sync-assessment-taxonomy.mjs');
} else writeFileSync(file, generated);
