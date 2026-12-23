import { describe, expect, it } from 'vitest';
import { FIRM_NAV, SP_NAV, TAB_KEYS, flatNav, navTab } from './nav';

describe('the firm menu (business 30.3)', () => {
  it('opens with the pure group "Otvoreno", its children by whose move it is', () => {
    const group = FIRM_NAV[0]!;
    expect(group).toMatchObject({ key: 'open-work', label: 'nav.open_work' });
    expect(group.segment).toBeUndefined();
    expect(group.children!.map((c) => c.segment)).toEqual(['attention', 'waiting-entrepreneur', 'waiting-statement']);
  });

  it('gives every phone tab a page and an icon, "Čeka vas" the icon of its group (R-30.4)', () => {
    const all = [...FIRM_NAV, ...SP_NAV];
    for (const key of ['dashboard', ...TAB_KEYS]) expect(navTab(key, all), key).toMatchObject({ segment: expect.any(String), icon: expect.anything() });
    expect(navTab('attention', all)).toMatchObject({ segment: 'attention', segments: ['attention'], icon: FIRM_NAV[0]!.icon });
    expect(navTab('nope', all)).toBeUndefined();
  });

  it('has no segment twice in one menu', () => {
    for (const nav of [FIRM_NAV, SP_NAV]) {
      const segments = flatNav(nav).map((i) => i.segment);
      expect(new Set(segments).size).toBe(segments.length);
    }
  });
});
