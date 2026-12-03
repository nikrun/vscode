import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planTestRun, PlanNode, testIdKey } from './testPlan';

class Node implements PlanNode<Node> {
  public readonly list: Node[] = [];

  public get children(): PlanNode<Node>['children'] {
    const list = this.list;
    return { size: list.length, forEach: (callback) => list.forEach((child) => callback(child)) };
  }

  constructor(
    public readonly id: string,
    public readonly parent: Node | undefined = undefined
  ) {
    parent?.list.push(this);
  }
}

/**
 * Two units like the Test Explorer builds them from `nik test --list`:
 *   U1 > U1.TA > U1.TA.M1, U1.TA.M2
 *      > U1.TB > U1.TB.M1
 *   U2 > U2.TC > U2.TC.M1
 */
function tree() {
  const u1 = new Node('U1');
  const ta = new Node('U1.TA', u1);
  const taM1 = new Node('U1.TA.M1', ta);
  const taM2 = new Node('U1.TA.M2', ta);
  const tb = new Node('U1.TB', u1);
  const tbM1 = new Node('U1.TB.M1', tb);
  const u2 = new Node('U2');
  const tc = new Node('U2.TC', u2);
  const tcM1 = new Node('U2.TC.M1', tc);
  return { roots: [u1, u2], u1, ta, taM1, taM2, tb, tbM1, u2, tc, tcM1 };
}

const leafIds = (plan: { leaves: Map<string, Node> }): string[] => Array.from(plan.leaves.values(), (n) => n.id).sort();

describe('planTestRun', () => {
  it('runs everything without filters when nothing is included or excluded', () => {
    const t = tree();
    for (const include of [undefined, []]) {
      const plan = planTestRun(t.roots, include, undefined);
      assert.equal(plan.runsEverything, true);
      assert.deepEqual(plan.filters, []);
      assert.deepEqual(leafIds(plan), ['U1.TA.M1', 'U1.TA.M2', 'U1.TB.M1', 'U2.TC.M1']);
    }
  });

  it('keys leaves case-insensitively, like the CLI compares ids', () => {
    const t = tree();
    const plan = planTestRun(t.roots, undefined, []);
    assert.equal(plan.leaves.get(testIdKey('u1.ta.m1')), t.taM1);
    assert.equal(testIdKey('Pascaline.Term.Test.TX.Run'), 'pascaline.term.test.tx.run');
  });

  it('filters on the requested items and drops items whose ancestor is requested', () => {
    const t = tree();
    const plan = planTestRun(t.roots, [t.ta, t.taM1, t.tcM1], undefined);
    assert.equal(plan.runsEverything, false);
    assert.deepEqual(plan.filters, ['U1.TA', 'U2.TC.M1']);
    assert.deepEqual(leafIds(plan), ['U1.TA.M1', 'U1.TA.M2', 'U2.TC.M1']);
  });

  it('does not run the methods of an excluded class (it used to run them)', () => {
    const t = tree();
    const plan = planTestRun(t.roots, [t.u1], [t.ta]);
    assert.deepEqual(leafIds(plan), ['U1.TB.M1']);
    assert.deepEqual(plan.filters, ['U1.TB']);
    assert.equal(plan.runsEverything, false);
  });

  it('turns run-all with an excluded unit into compact filters, not one per leaf', () => {
    const t = tree();
    const plan = planTestRun(t.roots, undefined, [t.u2]);
    assert.equal(plan.runsEverything, false);
    assert.deepEqual(plan.filters, ['U1']);
    assert.deepEqual(leafIds(plan), ['U1.TA.M1', 'U1.TA.M2', 'U1.TB.M1']);
  });

  it('splits only the partly excluded branch', () => {
    const t = tree();
    const plan = planTestRun(t.roots, undefined, [t.taM2]);
    assert.deepEqual(plan.filters, ['U1.TA.M1', 'U1.TB', 'U2']);
    assert.deepEqual(leafIds(plan), ['U1.TA.M1', 'U1.TB.M1', 'U2.TC.M1']);
  });

  it('drops included items below an excluded ancestor', () => {
    const t = tree();
    const plan = planTestRun(t.roots, [t.taM1, t.tcM1], [t.u1]);
    assert.deepEqual(plan.filters, ['U2.TC.M1']);
    assert.deepEqual(leafIds(plan), ['U2.TC.M1']);
  });

  it('plans nothing when everything requested is excluded', () => {
    const t = tree();
    const included = planTestRun(t.roots, [t.ta], [t.ta]);
    assert.equal(included.runsEverything, false);
    assert.deepEqual(included.filters, []);
    assert.equal(included.leaves.size, 0);

    const all = planTestRun(t.roots, undefined, [t.u1, t.u2]);
    assert.equal(all.runsEverything, false);
    assert.deepEqual(all.filters, []);
    assert.equal(all.leaves.size, 0);
  });

  it('runs everything for an empty tree', () => {
    const plan = planTestRun<Node>([], undefined, undefined);
    assert.equal(plan.runsEverything, true);
    assert.deepEqual(plan.filters, []);
    assert.equal(plan.leaves.size, 0);
  });
});
