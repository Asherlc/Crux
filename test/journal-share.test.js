import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineHTML } from '../.tools/journal-share.js';

test('exports a script-free privacy-limited gallery with escaped captions and labels', () => {
  const project={session:{notes:'PRIVATE_SESSION_NOTE',gps:{start:{lat:12.345,lon:67.89}},trace:[[123456,80,90,1,2]],hr:199},cover:null,items:[
    {data:'data:image/jpeg;base64,AAAA',name:'secret.jpg',key:'pin:1',at:100,note:'<img src=x onerror=alert(1)>'},
  ]};
  const anchors=[{key:'pin:1',label:'<script>climb & crag</script>',at:100,point:{lat:40,lon:10}}];
  const html=timelineHTML(project,anchors);
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/default-src 'none'/);
  assert.match(html,/img-src data:; media-src data:/);
  assert.doesNotMatch(html,/<script|<[^>]*onerror=|https?:|PRIVATE_SESSION_NOTE|secret\.jpg|123456|67\.89|199/);
  assert.match(html,/&lt;script&gt;climb &amp; crag&lt;\/script&gt;/);
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html,/Climbing timeline/);
  assert.match(html,/Original media may retain embedded metadata/);
  assert.doesNotMatch(html,/metadata-ok|Confirmation recorded/);
});

test('cover leads, remaining media sort by anchor time and repeated user entries remain distinct', () => {
  const opus='data:audio/opus;base64,T2dnUw==';
  const project={cover:2,items:[
    {data:opus,name:'memo.opus',key:'pin:1',at:9000,note:'pin caption'},
    {data:opus,name:'copy.opus',key:'climb:1',at:8000,note:'climb caption'},
    {data:'data:image/webp;base64,Q09WRVI=',name:'cover.webp',key:'track:1',at:7000,note:'cover caption'},
    {data:'data:video/mp4;base64,VklERU8=',name:'private.mov',key:'track:2',at:4000,note:'video caption'},
  ]};
  const anchors=[
    {key:'pin:1',label:'Pin place',at:4000},
    {key:'climb:1',label:'Climb label',at:3000},
    {key:'track:1',label:'Track label',at:1000},
    {key:'track:2',label:'Second track',at:2000},
  ];
  const html=timelineHTML(project,anchors);
  const cover=html.indexOf('cover caption'), track=html.indexOf('Second track'), climb=html.indexOf('Climb label'), pin=html.indexOf('Pin place');
  assert.ok(cover<track&&track<climb&&climb<pin);
  assert.equal((html.match(/data:audio\/opus;base64,T2dnUw==/g)||[]).length,2);
  assert.equal((html.match(/data:image\/webp;base64,Q09WRVI=/g)||[]).length,1);
  assert.match(html,/<audio controls preload="none"><source[^>]+type="audio\/opus">/);
  assert.match(html,/<video controls preload="none" playsinline>/);
  assert.doesNotMatch(html,/private\.mov|cover\.webp|memo\.opus/);
});

test('uses item time when anchor time is unavailable and rejects nonlocal media URLs', () => {
  const project={items:[
    {data:'data:image/png;base64,QQ==',key:'one',at:500,note:'later'},
    {data:'https://example.test/private.jpg',key:'two',at:100,note:'remote'},
    {data:'data:application/octet-stream;base64,T2dnUw==',name:'voice.opus',key:'three',at:200,note:'unsupported unnormalized'},
    {data:'data:audio/ogg;base64,T2dnUw==',key:'four',at:300,note:'earlier'},
  ]};
  const html=timelineHTML(project,[{key:'one',label:'One',at:null},{key:'four',label:'Four',at:null}]);
  assert.ok(html.indexOf('earlier')<html.indexOf('later'));
  assert.doesNotMatch(html,/example\.test|remote|unsupported unnormalized|data:application\/octet-stream/);
});

test('supports an empty project without revealing session content', () => {
  const html=timelineHTML({session:{notes:'private'},items:[],cover:null},[]);
  assert.match(html,/No media is attached/);
  assert.doesNotMatch(html,/private/);
});

class SvgNode {
  constructor(name, ownerDocument) { this.nodeName=name;this.ownerDocument=ownerDocument;this.attributes={};this.children=[];this.listeners={};this.style={};this.textContent=''; }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  appendChild(node) { this.children.push(node);return node; }
  removeChild(node) { this.children.splice(this.children.indexOf(node),1);return node; }
  addEventListener(name,fn) { (this.listeners[name] ||= []).push(fn); }
  get firstChild() { return this.children[0] || null; }
}
const xml = value => String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
class MockXMLSerializer {
  serializeToString(node) {
    const attrs=Object.entries(node.attributes).map(([key,value])=>` ${key}="${xml(value)}"`).join('');
    return `<${node.nodeName}${attrs}>${xml(node.textContent)}${node.children.map(child=>this.serializeToString(child)).join('')}</${node.nodeName}>`;
  }
}

test('opt-in activity map serializes a fresh safe SVG without private session data', () => {
  const session={mode:'Outdoor',startedAt:1700000000000,finishedAt:1700000010000,traceInterval:5,
    notes:'SESSION_NOTE_SECRET',hr:188,trace:[[0,null,100,40,10],[5,null,105,40.0001,10.0001]],
    gps:{start:{lat:40,lon:10},pins:[{lat:40.0001,lon:10.0001}]},
    attempts:[{routeIndex:0,startedAt:1700000001000,finishedAt:1700000009000,point:{lat:40.0001,lon:10.0001},beta:'BETA_SECRET'}],
    journal:{routes:{0:{name:'ROUTE_NAME_SECRET',notes:'ROUTE_NOTE_SECRET'}}}};
  const project={session,cover:null,items:[{data:'data:image/jpeg;base64,QUJD',name:'private-name.jpg',key:'pin:1',at:1700000005000,note:'caption'}]};
  const anchors=[
    {key:'start',label:'Trailhead',point:session.gps.start},
    {key:'pin:1',label:'Pin 1 secret place',point:session.gps.pins[0]},
    {key:'climb:1',label:'Climb 1 secret route',point:session.attempts[0].point},
    {key:'track:0',label:'Track zero',point:{lat:40,lon:10}},
    {key:'track:1',label:'Track one',point:{lat:40.0001,lon:10.0001}},
  ];
  const previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  const previousSerializer=Object.getOwnPropertyDescriptor(globalThis,'XMLSerializer');
  let creations=0, createdSvg=null;
  globalThis.document={createElementNS(namespace,name) { creations+=1;assert.equal(namespace,'http://www.w3.org/2000/svg');const node=new SvgNode(name,this);if(creations===1)createdSvg=node;return node; }};
  globalThis.XMLSerializer=MockXMLSerializer;
  try {
    const html=timelineHTML(project,anchors,true);
    assert.ok(creations>1);
    assert.equal(createdSvg.nodeName,'svg');
    assert.match(html,/<section class="track"><h2>Activity track<\/h2><svg viewBox="0 0 400 400"/);
    assert.match(html,/Gold ring marks attached media/);
    assert.match(html,/stroke="#f4c95d"/);
    assert.doesNotMatch(html,/SESSION_NOTE_SECRET|BETA_SECRET|ROUTE_NAME_SECRET|ROUTE_NOTE_SECRET|private-name\.jpg|1700000000000|40\.00000|10\.00000|<script|\son[a-z]+="|https?:/);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis,'document',previousDocument); else delete globalThis.document;
    if (previousSerializer) Object.defineProperty(globalThis,'XMLSerializer',previousSerializer); else delete globalThis.XMLSerializer;
  }
});

test('track stays opt-in and true option preserves output when GPS cannot be drawn', () => {
  const project={session:{mode:'Outdoor',notes:'private'},items:[],cover:null};
  const previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  const previousSerializer=Object.getOwnPropertyDescriptor(globalThis,'XMLSerializer');
  globalThis.document={createElementNS(namespace,name) { return new SvgNode(name,this); }};
  globalThis.XMLSerializer=MockXMLSerializer;
  try {
    const baseline=timelineHTML(project,[]);
    assert.equal(timelineHTML(project,[],false),baseline);
    assert.doesNotMatch(baseline,/<svg|class="track"/);
    assert.equal(timelineHTML(project,[],true),baseline);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis,'document',previousDocument); else delete globalThis.document;
    if (previousSerializer) Object.defineProperty(globalThis,'XMLSerializer',previousSerializer); else delete globalThis.XMLSerializer;
  }
});
