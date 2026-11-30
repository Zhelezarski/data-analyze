import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Fixture, FootballDataService, PastMatch, TeamForm } from './football-data.service';

type Mode = 'both' | 'either' | 'home' | 'away';
export type Market = 'htBtts' | 'eachHalf';
type HalfState = 'hit' | 'part' | 'none' | 'off';
type Phase = 'idle' | 'loading' | 'scanning' | 'done' | 'error';

interface Row {
  fixture: Fixture;
  home?: TeamForm;
  away?: TeamForm;
  error?: string;
}

interface Tile {
  key: string;
  left: HalfState;
  right: HalfState;
  title: string;
  empty?: boolean;
}

interface SideVM {
  key: 'home' | 'away';
  name: string;
  form?: TeamForm;
  tiles: Tile[];
  count: number;
  ok: boolean;
}

interface RowVM {
  row: Row;
  fits: boolean;
  sides: SideVM[];
}

interface GroupVM {
  key: number;
  league: string;
  country: string;
  rows: RowVM[];
}

export const MARKETS: Record<Market, { label: string; rule: string }> = {
  htBtts: { label: '1st-half BTTS', rule: 'Both teams score before the break' },
  eachHalf: { label: 'Goal in each half', rule: 'At least one goal in each half' },
};

const MODES: { key: Mode; label: string }[] = [
  { key: 'both', label: 'both teams' },
  { key: 'either', label: 'either team' },
  { key: 'home', label: 'home team' },
  { key: 'away', label: 'away team' },
];

const STORE_KEY = 'half-goals-settings';

function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readSettings(): Partial<{ market: Market; threshold: number; mode: Mode; upcomingOnly: boolean }> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

@Component({
  selector: 'app-root',
  imports: [DatePipe, NgTemplateOutlet],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  private api = inject(FootballDataService);

  readonly markets = MARKETS;
  readonly marketKeys: Market[] = ['htBtts', 'eachHalf'];
  readonly modes = MODES;
  readonly thresholds = [1, 2, 3, 4, 5];

  // settings (remembered between visits)
  private saved = readSettings();
  market = signal<Market>(this.saved.market === 'eachHalf' ? 'eachHalf' : 'htBtts');
  threshold = signal<number>([1, 2, 3, 4, 5].includes(this.saved.threshold ?? 0) ? this.saved.threshold! : 3);
  mode = signal<Mode>(MODES.some((m) => m.key === this.saved.mode) ? this.saved.mode! : 'both');
  upcomingOnly = signal<boolean>(this.saved.upcomingOnly ?? false);
  showAll = signal(false);
  selectedComps = signal<Set<number>>(new Set());

  // data
  date = signal(isoLocal(new Date()));
  rows = signal<Row[]>([]);
  phase = signal<Phase>('idle');
  done = signal(0);
  total = signal(0);
  waitMsg = signal('');
  error = signal('');
  expanded = signal<number | null>(null);
  private runId = 0;

  constructor() {
    effect(() => {
      const s = { market: this.market(), threshold: this.threshold(), mode: this.mode(), upcomingOnly: this.upcomingOnly() };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(s));
      } catch {
        /* storage unavailable: settings just won't persist */
      }
    });
    this.run();
  }

  // ---------- derived view state ----------

  isToday = computed(() => this.date() === isoLocal(new Date()));

  dayLabel = computed(() => {
    const [y, m, d] = this.date().split('-').map(Number);
    const day = new Date(y, m - 1, d);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((day.getTime() - today.getTime()) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    return day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  });

  fullDate = computed(() => {
    const [y, m, d] = this.date().split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  });

  competitions = computed(() => {
    const map = new Map<number, { id: number; name: string; country: string; count: number; first: number }>();
    for (const { fixture: f } of this.rows()) {
      const c = map.get(f.competitionId);
      if (c) c.count++;
      else map.set(f.competitionId, { id: f.competitionId, name: f.league, country: f.country, count: 1, first: f.start });
    }
    return [...map.values()].sort((a, b) => a.first - b.first);
  });

  /** Rows after the competition / upcoming filters. */
  viewRows = computed(() => {
    const sel = this.selectedComps();
    return this.rows().filter(
      (r) =>
        (!sel.size || sel.has(r.fixture.competitionId)) &&
        (!this.upcomingOnly() || r.fixture.status === 'notstarted'),
    );
  });

  qualifying = computed(() => this.viewRows().filter((r) => this.qualifies(r)));

  groups = computed<GroupVM[]>(() => {
    const source = this.showAll() ? this.viewRows() : this.qualifying();
    const map = new Map<number, GroupVM>();
    for (const r of source) {
      const f = r.fixture;
      let g = map.get(f.competitionId);
      if (!g) {
        g = { key: f.competitionId, league: f.league, country: f.country, rows: [] };
        map.set(f.competitionId, g);
      }
      g.rows.push(this.toVM(r));
    }
    return [...map.values()];
  });

  /** Ways to loosen the rule when nothing fits. */
  suggestions = computed(() => {
    const out: { label: string; apply: () => void }[] = [];
    if (this.mode() === 'both') out.push({ label: 'Either team', apply: () => this.mode.set('either') });
    if (this.threshold() > 1) {
      const n = this.threshold() - 1;
      out.push({ label: `At least ${n} of 5`, apply: () => this.threshold.set(n) });
    }
    return out;
  });

  // ---------- rules ----------

  private hit(m: PastMatch): boolean {
    return m[this.market()];
  }

  private count(form?: TeamForm): number {
    return form ? form.matches.filter((m) => this.hit(m)).length : 0;
  }

  qualifies(r: Row): boolean {
    if (!r.home || !r.away) return false;
    const t = this.threshold();
    const h = this.count(r.home) >= t;
    const a = this.count(r.away) >= t;
    switch (this.mode()) {
      case 'both': return h && a;
      case 'either': return h || a;
      case 'home': return h;
      case 'away': return a;
    }
  }

  private tile(m: PastMatch): Tile {
    const ht = m.htHome + m.htAway;
    const sh = m.ftHome + m.ftAway - ht;
    let left: HalfState;
    let right: HalfState;
    if (this.market() === 'htBtts') {
      left = m.htBtts ? 'hit' : ht > 0 ? 'part' : 'none';
      right = 'off';
    } else if (m.eachHalf) {
      left = right = 'hit';
    } else {
      left = ht > 0 ? 'part' : 'none';
      right = sh > 0 ? 'part' : 'none';
    }
    const date = new Date(m.start * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return {
      key: String(m.start),
      left,
      right,
      title: `${date}: ${m.home} ${m.ftHome}–${m.ftAway} ${m.away} (half-time ${m.htHome}–${m.htAway})`,
    };
  }

  private toVM(r: Row): RowVM {
    const t = this.threshold();
    const side = (key: 'home' | 'away', name: string, form?: TeamForm): SideVM => {
      // Oldest on the left, most recent on the right, padded to five.
      const tiles = (form?.matches ?? []).slice().reverse().map((m) => this.tile(m));
      while (form && tiles.length < 5) {
        tiles.unshift({ key: `e${tiles.length}`, left: 'off', right: 'off', title: 'No earlier game in the data', empty: true });
      }
      const count = this.count(form);
      return { key, name, form, tiles, count, ok: !!form && count >= t };
    };
    return {
      row: r,
      fits: this.qualifies(r),
      sides: [side('home', r.fixture.homeName, r.home), side('away', r.fixture.awayName, r.away)],
    };
  }

  isHit(m: PastMatch): boolean {
    return this.hit(m);
  }

  // ---------- actions ----------

  setDate(value: string) {
    if (!value || value === this.date()) return;
    this.date.set(value);
    this.run();
  }

  shiftDay(n: number) {
    const [y, m, d] = this.date().split('-').map(Number);
    this.setDate(isoLocal(new Date(y, m - 1, d + n)));
  }

  goToday() {
    this.setDate(isoLocal(new Date()));
  }

  openPicker(input: HTMLInputElement) {
    try {
      input.showPicker();
    } catch {
      input.focus();
    }
  }

  toggleComp(id: number) {
    this.selectedComps.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  clearComps() {
    this.selectedComps.set(new Set());
  }

  toggle(id: number) {
    this.expanded.update((cur) => (cur === id ? null : id));
  }

  retry() {
    this.api.clearCache();
    this.run();
  }

  /** Loads the day's fixtures, then every competition's results. */
  async run() {
    const id = ++this.runId;
    this.phase.set('loading');
    this.error.set('');
    this.rows.set([]);
    this.expanded.set(null);
    this.selectedComps.set(new Set());
    this.done.set(0);
    this.total.set(0);

    let fixtures: Fixture[];
    try {
      fixtures = await this.api.fixturesForDate(this.date());
    } catch (e) {
      if (id !== this.runId) return;
      this.error.set(this.describe(e));
      this.phase.set('error');
      return;
    }
    if (id !== this.runId) return;

    this.rows.set(fixtures.map((fixture) => ({ fixture })));
    const comps = [...new Set(fixtures.map((f) => f.competitionId))];
    this.total.set(comps.length);
    this.phase.set(comps.length ? 'scanning' : 'done');

    const loaded = new Set<number>();
    const failed = new Map<number, string>();
    for (const c of comps) {
      try {
        await this.api.loadCompetition(c, (m) => {
          if (id === this.runId) this.waitMsg.set(m);
        });
        loaded.add(c);
      } catch (e) {
        failed.set(c, this.describe(e));
      }
      if (id !== this.runId) return;
      this.done.update((n) => n + 1);
      // A team's form can span several competitions, so recompute every loaded row.
      this.rows.update((rs) =>
        rs.map((r) => {
          const f = r.fixture;
          if (failed.has(f.competitionId)) return { fixture: f, error: failed.get(f.competitionId) };
          if (!loaded.has(f.competitionId)) return r;
          return { fixture: f, home: this.api.teamForm(f.homeId, f.start), away: this.api.teamForm(f.awayId, f.start) };
        }),
      );
    }
    this.waitMsg.set('');
    this.phase.set('done');
  }

  private describe(e: any): string {
    const msg = e?.error?.message;
    if (e?.status === 0) return 'Couldn’t reach the data service. Check your connection and try again.';
    if (e?.status === 429) return 'The free data plan’s limit was reached. Wait a minute and try again.';
    if (e?.status === 403) return msg ? `The data service refused the request: ${msg}` : 'The data service refused the request.';
    return msg ?? e?.message ?? 'Something went wrong loading the data.';
  }
}
