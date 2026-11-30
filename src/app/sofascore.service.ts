import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

export interface Fixture {
  id: number;
  start: number; // unix seconds
  country: string;
  league: string;
  homeId: number;
  homeName: string;
  awayId: number;
  awayName: string;
  status: string; // notstarted | inprogress | finished ...
}

export interface PastMatch {
  start: number;
  home: string;
  away: string;
  htHome: number;
  htAway: number;
  btts: boolean;
}

export interface TeamForm {
  matches: PastMatch[]; // newest first, max 5
  bttsCount: number;
}

/**
 * Reads SofaScore's public JSON endpoints through the dev-server proxy (/sofa -> api.sofascore.com).
 */
@Injectable({ providedIn: 'root' })
export class SofascoreService {
  private http = inject(HttpClient);
  // Local dev uses the ng serve proxy; the hosted app uses the Supabase Edge Function.
  private base = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? '/sofa/api/v1'
    : 'https://ndbekxmysqgmqrrllbfm.supabase.co/functions/v1/sofa-proxy/api/v1';
  private formCache = new Map<number, Promise<TeamForm>>();

  /** All football fixtures whose kick-off falls on the given local date (YYYY-MM-DD). */
  async fixturesForDate(date: string): Promise<Fixture[]> {
    const res = await firstValueFrom(
      this.http.get<any>(`${this.base}/sport/football/scheduled-events/${date}`),
    );
    const [y, m, d] = date.split('-').map(Number);
    const dayStart = new Date(y, m - 1, d).getTime() / 1000;
    const dayEnd = new Date(y, m - 1, d + 1).getTime() / 1000;

    const seen = new Set<number>();
    const out: Fixture[] = [];
    for (const e of res?.events ?? []) {
      if (seen.has(e.id) || e.startTimestamp < dayStart || e.startTimestamp >= dayEnd) continue;
      seen.add(e.id);
      out.push({
        id: e.id,
        start: e.startTimestamp,
        country: e.tournament?.category?.name ?? '',
        league: e.tournament?.uniqueTournament?.name ?? e.tournament?.name ?? '',
        homeId: e.homeTeam.id,
        homeName: e.homeTeam.name,
        awayId: e.awayTeam.id,
        awayName: e.awayTeam.name,
        status: e.status?.type ?? '',
      });
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /** Last 5 finished matches of a team (before `beforeTs`) with first-half BTTS info. Cached per team. */
  teamForm(teamId: number, beforeTs: number): Promise<TeamForm> {
    let p = this.formCache.get(teamId);
    if (!p) {
      p = this.loadForm(teamId, beforeTs);
      this.formCache.set(teamId, p);
      p.catch(() => this.formCache.delete(teamId)); // allow retry on failure
    }
    return p;
  }

  clearCache() {
    this.formCache.clear();
  }

  private async loadForm(teamId: number, beforeTs: number): Promise<TeamForm> {
    const matches: PastMatch[] = [];
    // Page 0 is the most recent ~30 events; page 1 only if we still lack 5 with half-time data.
    for (let page = 0; page < 2 && matches.length < 5; page++) {
      const res = await firstValueFrom(
        this.http.get<any>(`${this.base}/team/${teamId}/events/last/${page}`),
      );
      const events = [...(res?.events ?? [])]
        .filter((e: any) => e.status?.type === 'finished' && e.startTimestamp < beforeTs)
        .sort((a: any, b: any) => b.startTimestamp - a.startTimestamp);

      for (const e of events) {
        if (matches.length >= 5) break;
        const h = e.homeScore?.period1;
        const a = e.awayScore?.period1;
        if (typeof h !== 'number' || typeof a !== 'number') continue; // no HT data -> skip
        if (matches.some((m) => m.start === e.startTimestamp)) continue;
        matches.push({
          start: e.startTimestamp,
          home: e.homeTeam?.name ?? '',
          away: e.awayTeam?.name ?? '',
          htHome: h,
          htAway: a,
          btts: h > 0 && a > 0,
        });
      }
      if (!res?.hasNextPage) break;
    }
    return { matches, bttsCount: matches.filter((m) => m.btts).length };
  }
}
