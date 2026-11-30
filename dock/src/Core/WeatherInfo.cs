using System;
using System.Collections.Generic;
using System.Globalization;

namespace Launcher.Core
{
    // Fork addition (2026-11-30): the clock and weather over the launcher background (dock --clock <weather file>). Vetro's service
    // fetches the forecast from Open-Meteo and writes it as a small TSV (app/service/dock-weather.js); this reads it. The texts are
    // German: the fork's TV is set to German, and Open-Meteo's weather codes (WMO 4677) carry no words of their own.

    /// <summary>One forecast day: the date, its WMO weather code, and the rounded highest and lowest temperature (°C).</summary>
    internal sealed class WeatherDay
    {
        public DateTime Date;
        public int Code, Max, Min;
    }

    /// <summary>
    /// The weather file: <c>at</c> (Unix seconds it was fetched), <c>place</c>, <c>now</c> (temperature, code, 1 by day / 0 at night) and
    /// up to four <c>day</c> lines (yyyy-MM-dd, code, max, min), tab separated; # starts a comment. Unknown lines are skipped, so a newer
    /// service can add some. Null when there is no usable <c>now</c> line.
    /// </summary>
    internal sealed class WeatherInfo
    {
        /// <summary>Older than this, the weather is not shown (the clock stays): a TV without network keeps no stale forecast up.</summary>
        public static readonly TimeSpan MaxAge = TimeSpan.FromHours(3);

        public long At;
        public string Place = "";
        public int Temp, Code;
        public bool Day = true;
        public readonly List<WeatherDay> Days = new List<WeatherDay>();

        public static WeatherInfo Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            var w = new WeatherInfo();
            bool now = false;
            foreach (string raw in text.Split('\n'))
            {
                string line = raw.TrimEnd('\r');
                if (line.Length == 0 || line[0] == '#') continue;
                string[] f = line.Split('\t');
                int a, b, c;
                switch (f[0])
                {
                    case "at":
                        long at;
                        if (f.Length >= 2 && long.TryParse(f[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out at)) w.At = at;
                        break;
                    case "place":
                        if (f.Length >= 2) w.Place = f[1].Length > 60 ? f[1].Substring(0, 60) : f[1];
                        break;
                    case "now":
                        if (f.Length >= 4 && Int(f[1], out a) && Int(f[2], out b) && Int(f[3], out c)) { w.Temp = a; w.Code = b; w.Day = c != 0; now = true; }
                        break;
                    case "day":
                        DateTime d;
                        if (f.Length >= 5 && w.Days.Count < 4 && DateTime.TryParseExact(f[1], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out d)
                            && Int(f[2], out a) && Int(f[3], out b) && Int(f[4], out c))
                            w.Days.Add(new WeatherDay { Date = d, Code = a, Max = b, Min = c });
                        break;
                }
            }
            return now ? w : null;
        }

        private static bool Int(string s, out int v) { return int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out v) && v > -1000 && v < 1000; }

        /// <summary>Fetched within <see cref="MaxAge"/> of <paramref name="utcNow"/> (and not from the future, a clock that jumped).</summary>
        public bool Fresh(DateTime utcNow)
        {
            if (At <= 0) return false;
            var age = utcNow - DateTimeOffset.FromUnixTimeSeconds(At).UtcDateTime;
            return age >= TimeSpan.FromMinutes(-10) && age <= MaxAge;
        }

        /// <summary>The forecast days after <paramref name="today"/>, at most <paramref name="n"/>.</summary>
        public List<WeatherDay> Next(DateTime today, int n)
        {
            var r = new List<WeatherDay>();
            foreach (var d in Days) if (d.Date.Date > today.Date && r.Count < n) r.Add(d);
            return r;
        }

        /// <summary>Today's line, or null when the file has none for that date.</summary>
        public WeatherDay Today(DateTime today)
        {
            foreach (var d in Days) if (d.Date.Date == today.Date) return d;
            return null;
        }
    }

    /// <summary>The words and picture names of the clock and weather overlay.</summary>
    internal static class InfoText
    {
        private static readonly string[] WeekDays = { "Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag" };
        private static readonly string[] ShortDays = { "So", "Mo", "Di", "Mi", "Do", "Fr", "Sa" };
        private static readonly string[] Months = { "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember" };

        public static string Clock(DateTime t) { return t.ToString("HH:mm", CultureInfo.InvariantCulture); }
        public static string Date(DateTime t) { return WeekDays[(int)t.DayOfWeek] + ", " + t.Day + ". " + Months[t.Month - 1]; }
        public static string ShortDay(DateTime t) { return ShortDays[(int)t.DayOfWeek]; }
        public static string Temp(int c) { return (c < 0 ? "−" + (-c) : c.ToString(CultureInfo.InvariantCulture)) + "°"; }
        public static string Range(int max, int min) { return Temp(max) + " / " + Temp(min); }

        /// <summary>German words for a WMO weather code (Open-Meteo's weather_code); empty for a code it does not know.</summary>
        public static string Condition(int code, bool day)
        {
            switch (code)
            {
                case 0: return day ? "Sonnig" : "Klar";
                case 1: return day ? "Überwiegend sonnig" : "Überwiegend klar";
                case 2: return "Teils bewölkt";
                case 3: return "Bedeckt";
                case 45: case 48: return "Nebel";
                case 51: case 53: case 55: return "Nieselregen";
                case 56: case 57: return "Gefrierender Niesel";
                case 61: return "Leichter Regen";
                case 63: return "Regen";
                case 65: return "Starker Regen";
                case 66: case 67: return "Gefrierender Regen";
                case 71: return "Leichter Schneefall";
                case 73: return "Schneefall";
                case 75: return "Starker Schneefall";
                case 77: return "Schneegriesel";
                case 80: case 81: return "Regenschauer";
                case 82: return "Heftige Schauer";
                case 85: case 86: return "Schneeschauer";
                case 95: return "Gewitter";
                case 96: case 99: return "Gewitter mit Hagel";
                default: return "";
            }
        }

        /// <summary>The picture in res/weather for a code: sun, moon, partly, partly_night, cloud, fog, drizzle, rain, snow or thunder.</summary>
        public static string Icon(int code, bool day)
        {
            if (code == 0) return day ? "sun" : "moon";
            if (code == 1 || code == 2) return day ? "partly" : "partly_night";
            if (code == 3) return "cloud";
            if (code == 45 || code == 48) return "fog";
            if (code >= 51 && code <= 57) return "drizzle";
            if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
            if ((code >= 71 && code <= 77) || code == 85 || code == 86) return "snow";
            if (code >= 95 && code <= 99) return "thunder";
            return "cloud";
        }
    }
}
