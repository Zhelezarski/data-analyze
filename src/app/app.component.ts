import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Fixture, FootballDataService, PastMatch, TeamForm } from './football-data.service';

type Mode = 'both' | 'either' | 'home' | 'away';
export type Market = 'htBtts' | 'eachHalf';

export const MARKETS: Record<Market, { label: string; short: string; rule: string }> = {
  htBtts: { label: '1st-half BTTS', short: 'HT-BTTS', rule: 'both teams scored in the 1st half' },
  eachHalf: { label: 'Goal in each half', short: 'Each half', rule: 'at least one goal was scored in each half' },
};

interface Row {
  fixture: Fixture;
  home?: TeamForm;
  away?: TeamForm;
  error?: string;
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'app-root',
  imports: [FormsModule, DatePipe],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  private api = inject(FootballDataService);

  readonly markets = MARKETS;

  // settings
  market = signal<Market>('htBtts');
  date = signal(todayLocal());
  threshold = signal(3);
  mode = signal<Mode>('both');
  leagueFilter = signal('');
  onlyNotStarted = signal(true);

  // state
  fixtures = signal<Fixture[]>([]);
  rows = signal<Row[]>([]);
  loading = signal(false);
  scanning = signal(false);
  done = signal(0);
  total = signal(0);
  waitMsg = signal('');
  error = signal('');
  expanded = signal<number | null>(null);
  showAll = signal(false);
  private stopRequested = false;

  /** Fixtures that will be scanned (after league / status filter). */
  scope = computed(() => {
    const q = this.leagueFilter().trim().toLowerCase();
    return this.fixtures().filter(
      (f) =>
        (!this.onlyNotStarted() || f.status === 'notstarted') &&
        (!q || `${f.country} ${f.league}`.toLowerCase().includes(q)),
    );
  });

  scanned = computed(() => this.rows().filter((r) => r.home && r.away).length);
  qualifying = computed(() => this.rows().filter((r) => this.qualifies(r)));
  visibleRows = computed(() => (this.showAll() ? this.rows() : this.qualifying()));

  /** Whether a past match counts for the selected market. */
  hit(m: PastMatch): boolean {
    return m[this.market()];
  }

  /** How many of a team's last 5 count for the selected market. */
  count(form: TeamForm): number {
    return form.matches.filter((m) => this.hit(m)).length;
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

  async loadFixtures() {
    this.loading.set(true);
    this.error.set('');
    this.rows.set([]);
    try {
      this.fixtures.set(await this.api.fixturesForDate(this.date()));
    } catch (e: any) {
      this.fixtures.set([]);
      this.error.set(this.describe(e));
    } finally {
      this.loading.set(false);
    }
  }

  async scan() {
    if (!this.fixtures().length) await this.loadFixtures();
    const list = this.scope();
    if (!list.length) return;

    this.stopRequested = false;
    this.scanning.set(true);
    this.error.set('');
    this.rows.set(list.map((fixture) => ({ fixture })));

    // One request per competition gives the form of every team in it.
    const comps = [...new Set(list.map((f) => f.competitionId))];
    this.total.set(comps.length);
    this.done.set(0);
    const failed = new Map<number, string>();

    for (const c of comps) {
      if (this.stopRequested) break;
      try {
        await this.api.loadCompetition(c, (m) => this.waitMsg.set(m));
      } catch (e: any) {
        failed.set(c, this.describe(e));
      }
      this.done.update((n) => n + 1);
      // Recompute every row: a team's form can span several loaded competitions.
      this.rows.update((rs) =>
        rs.map((r) => {
          const f = r.fixture;
          if (failed.has(f.competitionId)) return { fixture: f, error: failed.get(f.competitionId) };
          if (comps.indexOf(f.competitionId) > comps.indexOf(c)) return r; // not loaded yet
          return { fixture: f, home: this.api.teamForm(f.homeId, f.start), away: this.api.teamForm(f.awayId, f.start) };
        }),
      );
    }
    this.waitMsg.set('');
    this.scanning.set(false);
  }

  stop() {
    this.stopRequested = true;
  }

  refresh() {
    this.api.clearCache();
    this.fixtures.set([]);
    this.scan();
  }

  toggle(id: number) {
    this.expanded.update((cur) => (cur === id ? null : id));
  }

  private describe(e: any): string {
    const msg = e?.error?.message;
    if (e?.status === 403) return msg ? `Access refused: ${msg}` : 'Access refused (403).';
    if (e?.status === 429) return 'Rate limit hit – wait a minute and try again.';
    if (e?.status === 0) return 'Network error – check your connection.';
    return msg ?? e?.message ?? 'Unknown error';
  }
}
