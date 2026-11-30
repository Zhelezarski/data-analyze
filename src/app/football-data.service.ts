import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

export interface Fixture {
  id: number;
  start: number; // unix seconds
  country: string;
  league: string;
  competitionId: number;
  homeId: number;
  homeName: string;
  awayId: number;
  awayName: string;
  status: string; // notstarted | inprogress | finished | other
}

export interface PastMatch {
  start: number;
  home: string;
  away: string;
  htHome: number;
  htAway: number;
  ftHome: number; // after 90 minutes (extra time excluded)
  ftAway: number;
  htBtts: boolean; // both teams scored in the 1st half
  eachHalf: boolean; // at least one goal in each half
}

export interface TeamForm {
  matches: PastMatch[]; // newest first, max 5
}

const PROXY = 'https://ndbekxmysqgmqrrllbfm.supabase.co/functions/v1/sofa-proxy';

function mapStatus(s: string): string {
  if (s === 'SCHEDULED' || s === 'TIMED') return 'notstarted';
  if (s === 'IN_PLAY' || s === 'PAUSED') return 'inprogress';
  if (s === 'FINISHED') return 'finished';
  return s.toLowerCase();
}

/**
 * football-data.org v4 data through the Supabase proxy (which holds the API key).
 * Team form is computed from each competition's finished matches, so one request per
 * competition covers every team in it.
 */
@Injectable({ providedIn: 'root' })
export class FootballDataService {
  private http = inject(HttpClient);
  private loaded = new Set<number>();
  private teamMatches = new Map<number, PastMatch[]>();

  async fixturesForDate(date: string): Promise<Fixture[]> {
    const [y, m, d] = date.split('-').map(Number);
    const dayStart = new Date(y, m - 1, d).getTime() / 1000;
    const dayEnd = new Date(y, m - 1, d + 1).getTime() / 1000;
    const iso = (t: Date) => t.toISOString().slice(0, 10);
    // Query one day either side in UTC, then keep the local-date matches.
    const from = iso(new Date((dayStart - 86400) * 1000));
    const to = iso(new Date((dayEnd + 86400) * 1000));

    const res = await this.get<any>(`/v4/matches?dateFrom=${from}&dateTo=${to}`);
    return (res?.matches ?? [])
      .map((e: any): Fixture => ({
        id: e.id,
        start: Date.parse(e.utcDate) / 1000,
        country: e.area?.name ?? '',
        league: e.competition?.name ?? '',
        competitionId: e.competition?.id,
        homeId: e.homeTeam?.id,
        homeName: e.homeTeam?.shortName || e.homeTeam?.name || 'TBD',
        awayId: e.awayTeam?.id,
        awayName: e.awayTeam?.shortName || e.awayTeam?.name || 'TBD',
        status: mapStatus(e.status ?? ''),
      }))
      .filter((f: Fixture) => f.start >= dayStart && f.start < dayEnd && f.homeId && f.awayId)
      .sort((a: Fixture, b: Fixture) => a.start - b.start);
  }

  /** Loads a competition's finished matches (once per session). */
  async loadCompetition(id: number, onWait?: (msg: string) => void): Promise<void> {
    if (this.loaded.has(id)) return;
    const res = await this.get<any>(`/v4/competitions/${id}/matches?status=FINISHED`, onWait);
    for (const e of res?.matches ?? []) {
      const h = e.score?.halfTime?.home;
      const a = e.score?.halfTime?.away;
      // Use the 90-minute score when a match went to extra time.
      const ft = e.score?.regularTime ?? e.score?.fullTime;
      if (typeof h !== 'number' || typeof a !== 'number') continue;
      if (typeof ft?.home !== 'number' || typeof ft?.away !== 'number') continue;
      const pm: PastMatch = {
        start: Date.parse(e.utcDate) / 1000,
        home: e.homeTeam?.shortName || e.homeTeam?.name || '',
        away: e.awayTeam?.shortName || e.awayTeam?.name || '',
        htHome: h,
        htAway: a,
        ftHome: ft.home,
        ftAway: ft.away,
        htBtts: h > 0 && a > 0,
        eachHalf: h + a > 0 && ft.home + ft.away > h + a,
      };
      for (const t of [e.homeTeam?.id, e.awayTeam?.id]) {
        if (!t) continue;
        const list = this.teamMatches.get(t) ?? [];
        list.push(pm);
        this.teamMatches.set(t, list);
      }
    }
    this.loaded.add(id);
  }

  /** Last 5 finished matches (from loaded competitions) before `beforeTs`. */
  teamForm(teamId: number, beforeTs: number): TeamForm {
    const matches = (this.teamMatches.get(teamId) ?? [])
      .filter((m) => m.start < beforeTs)
      .sort((x, y) => y.start - x.start)
      .slice(0, 5);
    return { matches };
  }

  clearCache() {
    this.loaded.clear();
    this.teamMatches.clear();
  }

  /** GET with automatic wait-and-retry when the free plan's rate limit (429) is hit. */
  private async get<T>(path: string, onWait?: (msg: string) => void): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await firstValueFrom(this.http.get<T>(PROXY + path));
      } catch (e) {
        if (!(e instanceof HttpErrorResponse) || e.status !== 429 || attempt >= 3) throw e;
        const secs = Number(e.headers.get('X-RequestCounter-Reset')) || 60;
        for (let s = secs; s > 0; s--) {
          onWait?.(`Free plan rate limit – waiting ${s}s…`);
          await new Promise((r) => setTimeout(r, 1000));
        }
        onWait?.('');
      }
    }
  }
}
