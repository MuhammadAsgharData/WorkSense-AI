import type { CalendarMeeting } from "../types";

interface GoogleCalendarEvent {
  id?: string;
  summary?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
}

function formatTime(dateIso: string): string {
  return new Date(dateIso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export async function fetchGoogleCalendarMeetings(calendarId: string): Promise<CalendarMeeting[]> {
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const url = `/api/google-calendar?calendarId=${encodeURIComponent(calendarId)}&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;

  const response = await fetch(url);
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Calendar API error (${response.status}): ${errorText}`);
  }

  const data = (await response.json()) as { items?: GoogleCalendarEvent[] };
  const items = data.items ?? [];
  return items
    .filter((item) => item.start?.dateTime && item.end?.dateTime)
    .map((item) => {
      const start = item.start?.dateTime || "";
      const end = item.end?.dateTime || "";
      const durationMin = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
      return {
        id: item.id || crypto.randomUUID(),
        title: item.summary || "Untitled meeting",
        time: formatTime(start),
        durationMin
      };
    });
}

export async function fetchGoogleCalendarMeetingsWithAccessToken(
  accessToken: string,
  calendarId = "primary"
): Promise<CalendarMeeting[]> {
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const apiUrl = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
  apiUrl.searchParams.set("singleEvents", "true");
  apiUrl.searchParams.set("orderBy", "startTime");
  apiUrl.searchParams.set("timeMin", timeMin);
  apiUrl.searchParams.set("timeMax", timeMax);
  apiUrl.searchParams.set("maxResults", "20");

  const response = await fetch(apiUrl.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Calendar OAuth API error (${response.status}): ${errorText}`);
  }

  const data = (await response.json()) as { items?: GoogleCalendarEvent[] };
  const items = data.items ?? [];
  return items
    .filter((item) => item.start?.dateTime && item.end?.dateTime)
    .map((item) => {
      const start = item.start?.dateTime || "";
      const end = item.end?.dateTime || "";
      const durationMin = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
      return {
        id: item.id || crypto.randomUUID(),
        title: item.summary || "Untitled meeting",
        time: formatTime(start),
        durationMin
      };
    });
}
