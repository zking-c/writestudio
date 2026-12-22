import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentActions } from '../src/shared/agent.mjs';

test('parseAgentActions extracts valid actions and strips blocks from reply text', () => {
  const reply = [
    'Erledigt, hier der Abschnitt.',
    '```ws-action',
    JSON.stringify({ action: 'insert_text', html: '<p>Hallo<script>alert(1)</script></p>' }),
    '```'
  ].join('\n');
  const { text, actions } = parseAgentActions(reply);
  assert.equal(text, 'Erledigt, hier der Abschnitt.');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'insert_text');
  assert.equal(actions[0].html, '<p>Hallo</p>');
});

test('parseAgentActions validates mindmap_add_nodes and rejects unknown actions or bad JSON', () => {
  const reply = [
    '```ws-action',
    JSON.stringify({ action: 'mindmap_add_nodes', nodes: [{ text: 'Idee A', parent: 'Hauptthema' }, { text: '  ' }] }),
    '```',
    '```ws-action',
    JSON.stringify({ action: 'delete_everything' }),
    '```',
    '```ws-action',
    '{broken-json',
    '```'
  ].join('\n');
  const { actions } = parseAgentActions(reply);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'mindmap_add_nodes');
  assert.equal(actions[0].nodes.length, 1);
  assert.equal(actions[0].nodes[0].text, 'Idee A');
});
