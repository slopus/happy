import { describe, expect, it } from 'vitest';
import { CommonActions, StackActions, StackRouter } from '@react-navigation/routers';
import { compactSessionNavigation } from './nativeSessionRouter';
const config = { routeNames: ['index', 'session/[id]', 'session/[id]/info', 'projects', 'settings'], routeParamList: {}, routeGetIdList: {} };
const base = StackRouter({ initialRouteName: 'index' });
const route = (name: string, id?: string) => ({ name, ...(id ? { params: { id } } : {}) });
const state = () => base.getRehydratedState({ stale: true, routes: [route('index'), route('session/[id]', 'a'), route('session/[id]/info', 'a')] }, config);
describe('atomic native session navigation', () => {
 it('switches a session in one action while Back reaches home', () => {
  const previous = state(); const action = CommonActions.navigate('session/[id]', { id: 'b' });
  const next = compactSessionNavigation(base, previous, action, config)!;
  expect(next.routes.map(r => r.name)).toEqual(['index', 'session/[id]']);
  expect(next.routes[0].key).toBe(previous.routes[0].key);
  expect(next.routes[1].params).toEqual({ id: 'b' });
  expect(base.getStateForAction(next, { type: 'GO_BACK' }, config)?.index).toBe(0);
 });
 it('keeps only the final destination across A to B to C and keeps normal details', () => {
  let next = state();
  for (const id of ['b', 'c']) next = compactSessionNavigation(base, next, CommonActions.navigate('session/[id]', { id }), config)!;
  expect(next.routes).toHaveLength(2); expect(next.routes[1].params).toEqual({ id: 'c' });
  const detail = compactSessionNavigation(base, next, StackActions.push('session/[id]/info', { id: 'c' }), config)!;
  expect(detail.routes).toHaveLength(3);
 });
 it('compacts project chat entry without resetting the parent drawer', () => {
  const next = compactSessionNavigation(base, state(), CommonActions.navigate('projects', { view: 'chat', conversation: 'task' }), config)!;
  expect(next.routes.map(r => r.name)).toEqual(['index', 'projects']);
  expect(next.routes[1].params).toMatchObject({ conversation: 'task' });
 });
});
