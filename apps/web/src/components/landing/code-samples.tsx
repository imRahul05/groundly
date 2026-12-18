'use client';

import { useState, type ReactNode } from 'react';
import s from './landing.module.css';

const K = ({ children }: { children: ReactNode }) => <span className={s.codeKey}>{children}</span>;
const V = ({ children }: { children: ReactNode }) => <span className={s.codeString}>{children}</span>;
const Note = ({ children }: { children: ReactNode }) => <span className={s.codeNote}>{children}</span>;

const SAMPLES: readonly { tab: string; body: ReactNode }[] = [
  {
    tab: 'curl',
    body: (
      <>
        <Note># Ask a question with a Groundly access key</Note>
        {'\n'}curl https://api.example.com/v1/answers \{'\n'}
        {'  '}-H <V>&quot;Authorization: Bearer gly_…&quot;</V> \{'\n'}
        {'  '}-H <V>&quot;Content-Type: application/json&quot;</V> \{'\n'}
        {'  '}-d <V>{`'{"question": "When can the lease be renewed?"}'`}</V>
        {'\n\n'}
        <Note># →</Note>
        {'\n{ '}
        <K>&quot;answer&quot;</K>: <V>&quot;For two years with 90 days&apos; notice [1].&quot;</V>,{'\n  '}
        <K>&quot;citations&quot;</K>: [{'{ '}
        <K>&quot;documentTitle&quot;</K>: <V>&quot;Lease&quot;</V>, <K>&quot;pageNumber&quot;</K>: 7 {'}'}],{'\n  '}
        <K>&quot;confidence&quot;</K>: <V>&quot;high&quot;</V> {'}'}
      </>
    ),
  },
  {
    tab: 'stream',
    body: (
      <>
        <Note># &quot;stream&quot;: true → server-sent events</Note>
        {'\n'}event: <K>step</K>{'          '}data: {'{ '}label: <V>&quot;Searching your documents&quot;</V> {'}'}
        {'\n'}event: <K>citations</K>{'     '}data: {'{ '}citations: [...], confidence {'}'}
        {'\n'}event: <K>delta</K>{'         '}data: {'{ '}text: <V>&quot;For two years&quot;</V> {'}'}
        {'\n'}event: <K>delta</K>{'         '}data: {'{ '}text: <V>&quot; with 90 days&apos; notice [1].&quot;</V> {'}'}
        {'\n'}event: <K>verification</K>{'  '}data: {'{ '}status: <V>&quot;verified&quot;</V> {'}'}
        {'\n'}event: <K>done</K>{'          '}data: {'{ '}answer, citations, usage {'}'}
      </>
    ),
  },
  {
    tab: 'MCP config',
    body: (
      <>
        {'{\n  '}
        <K>&quot;mcpServers&quot;</K>: {'{\n    '}
        <K>&quot;groundly&quot;</K>: {'{\n      '}
        <K>&quot;url&quot;</K>: <V>&quot;https://api.example.com/mcp&quot;</V>,{'\n      '}
        <K>&quot;headers&quot;</K>: {'{ '}
        <K>&quot;Authorization&quot;</K>: <V>&quot;Bearer gly_…&quot;</V> {'}'}
        {'\n    }\n  }\n}\n'}
        <Note># tools: list_documents · search_documents · ask_documents</Note>
      </>
    ),
  },
];

/** A small terminal with three examples of using Groundly from code. */
export function CodeSamples() {
  const [active, setActive] = useState(0);
  return (
    <div className={s.terminal}>
      <div className={s.terminalTabs} role="group" aria-label="Code examples">
        {SAMPLES.map((sample, i) => (
          <button key={sample.tab} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>
            {sample.tab}
          </button>
        ))}
      </div>
      <pre>{SAMPLES[active].body}</pre>
    </div>
  );
}
