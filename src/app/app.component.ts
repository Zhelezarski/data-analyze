import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Fixture, SofascoreService, TeamForm } from './sofascore.service';

type Mode = 'both' | 'either' | 'home' | 'away';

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
  private api = inject(SofascoreService);

  // settings
  date = signal(todayLocal());
  threshold = signal(3);
  mode = signal<Mode>('both');
  leagueFilter = signal('');
  onlyNotStarted = signal(true);
  concurrency = 6;

  // state
  fixtures = signal<Fixture[]>([]);
  rows = signal<Row[]>([]);
  loading = signal(false);
  scanning = signal(false);
  done = signal(0);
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

  qualifying = computed(() => this.rows().filter((r) => this.qualifies(r)));
  visibleRows = computed(() => (this.showAll() ? this.rows() : this.qualifying()));

  qualifies(r: Row): boolean {
    if (!r.home || !r.away) return false;
    const t = this.threshold();
    const h = r.home.bttsCount >= t;
    const a = r.away.bttsCount >= t;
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
    this.done.set(0);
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
    this.done.set(0);
    this.rows.set(list.map((fixture) => ({ fixture })));

    let next = 0;
    const worker = async () => {
      while (!this.stopRequested && next < list.length) {
        const idx = next++;
        const f = list[idx];
        let patch: Partial<Row>;
        try {
          const [home, away] = await Promise.all([
            this.api.teamForm(f.homeId, f.start),
            this.api.teamForm(f.awayId, f.start),
          ]);
          patch = { home, away };
        } catch (e: any) {
          patch = { error: this.describe(e) };
        }
        this.rows.update((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
        this.done.update((n) => n + 1);
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, worker));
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
    if (e?.status === 403) return 'SofaScore refused the request (403). Wait a bit and try again, or lower the concurrency.';
    if (e?.status === 404) return 'No data found (404).';
    if (e?.status === 0) return 'Network error – is the app running with "npm start" (the proxy is needed)?';
    return e?.message ?? 'Unknown error';
  }
}
