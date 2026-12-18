import test from 'node:test';
import assert from 'node:assert/strict';
import { drawTrack } from '../.tools/journal-map.js';

class Node {
  constructor(name, ownerDocument) { this.nodeName=name;this.ownerDocument=ownerDocument;this.attributes={};this.children=[];this.listeners={};this.style={};this.textContent=''; }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  getAttribute(key) { return this.attributes[key]; }
  appendChild(node) { this.children.push(node);return node; }
  removeChild(node) { this.children.splice(this.children.indexOf(node),1);return node; }
  addEventListener(name,fn) { (this.listeners[name] ||= []).push(fn); }
  get firstChild() { return this.children[0] || null; }
  click() { (this.listeners.click || []).forEach(fn=>fn({})); }
}
class Document { createElementNS(ns,name) { return new Node(name,this); } }
const svg = () => new Node('svg',new Document());
function all(node) { return [node,...node.children.flatMap(all)]; }
const session={mode:'Outdoor',startedAt:1000,finishedAt:11000,traceInterval:5,
  trace:[[0,null,100,40,10],[5,null,null,null,null],[10,null,110,40.0002,10.0002]],
  gps:{start:{lat:40,lon:10},pins:[{lat:40.0001,lon:10.0001},{lat:40.0001,lon:10.0001}]},
  attempts:[{routeIndex:0,startedAt:2000,finishedAt:9000,point:{lat:40.0002,lon:10.0002}}]};
const anchors=[
  {key:'session',label:'Session',at:1000,point:null},
  {key:'start',label:'Trailhead',at:1000,point:{lat:40,lon:10}},
  {key:'pin:1',label:'Pin 1',at:3000,point:{lat:40.0001,lon:10.0001}},
  {key:'pin:2',label:'Pin 2',at:4000,point:{lat:40.0001,lon:10.0001}},
  {key:'climb:1',label:'Climb 1',at:2000,point:{lat:40.0002,lon:10.0002}},
  {key:'track:0',label:'Track point 1',at:1000,point:{lat:40,lon:10}},
  {key:'track:2',label:'Track point 3',at:11000,point:{lat:40.0002,lon:10.0002}},
];

test('draws shared track geometry with north, phase colors and broken GPS gaps', () => {
  const root=svg();
  assert.equal(drawTrack(root,session,anchors,[],null,()=>{}),true);
  assert.equal(root.getAttribute('viewBox'),'0 0 400 400');
  const children=all(root);
  assert.equal(children.filter(node=>node.getAttribute('data-kind')==='track').length,0);
  assert.equal(children.filter(node=>node.getAttribute('data-kind')==='trace-point').length,2);
  assert.equal(children.filter(node=>node.getAttribute('data-kind')==='north').length,0);
  assert.ok(children.some(node=>node.nodeName==='text'&&node.textContent==='N'));
  assert.ok(children.some(node=>node.getAttribute('fill')==='#72dce8'));
});

test('dateline points reuse the model projection without a world-spanning line', () => {
  const across={mode:'Boulder',startedAt:0,finishedAt:20000,traceInterval:20,
    trace:[[0,0,0,0,179.999],[20,0,0,0,-179.999]]};
  const root=svg();
  assert.equal(drawTrack(root,across,[],[],null,null),true);
  const line=all(root).find(node=>node.getAttribute('data-kind')==='track');
  assert.ok(line);
  assert.ok(Math.abs(Number(line.getAttribute('x2'))-Number(line.getAttribute('x1')))<400);
});

test('markers select media anchors, labels avoid duplicate pins and selected ring stays on top', () => {
  const root=svg(),picked=[];
  const items=[{key:'track:2',data:'data:image/jpeg;base64,AA=='}];
  drawTrack(root,session,anchors,items,'track:2',key=>picked.push(key));
  const children=all(root);
  const trace=children.find(node=>node.getAttribute('data-key')==='track:2'&&node.getAttribute('data-kind')==='trace-point');
  const start=children.find(node=>node.getAttribute('data-key')==='start');
  const pin=children.find(node=>node.getAttribute('data-key')==='pin:1');
  const climb=children.find(node=>node.getAttribute('data-key')==='climb:1');
  assert.equal(trace.getAttribute('stroke'),'#f4c95d');
  trace.click();start.click();pin.click();climb.click();
  assert.deepEqual(picked,['track:2','start','pin:1','climb:1']);
  assert.ok(trace.getAttribute('aria-label'));
  assert.equal(children.filter(node=>node.getAttribute('data-kind')==='label'&&node.textContent==='R1').length,0);
  const labels=children.filter(node=>node.getAttribute('data-kind')==='label'&&['1','2'].includes(node.textContent));
  assert.equal(labels.length,2);
  assert.notEqual(labels[0].getAttribute('x'),labels[1].getAttribute('x'));
  assert.equal(root.firstChild.children.at(-1).getAttribute('data-kind'),'selected');
  assert.equal(root.firstChild.children.at(-1).getAttribute('pointer-events'),'none');
});

test('clears previous drawing and returns false without drawable GPS locations', () => {
  const root=svg();
  drawTrack(root,session,anchors,[],null,null);
  assert.equal(drawTrack(root,{mode:'Boulder',trace:[[0,10,null,null,null]]},[],[],null,null),false);
  assert.equal(root.firstChild,null);
  assert.equal(root.getAttribute('viewBox'),'0 0 400 400');
});
