using System;
using System.IO;
using Launcher.Core;
using Launcher.Native;

namespace Launcher.Ui
{
    /// <summary>
    /// Fork addition (2026-11-30): a big clock with the date at the top left, and the weather at the top right (now, today's range and
    /// the next three days), drawn on the launcher background's own canvas above its image, so it shows exactly when the background
    /// shows (over the empty live-TV screen) and never over an app. The weather comes from the file Vetro's service writes
    /// (WeatherInfo); without a fresh one only the clock stands. Laid out for 1080 lines and scaled to the screen.
    /// </summary>
    internal sealed class InfoOverlay
    {
        private const string Thin = "SamsungOneUI 200", Light = "SamsungOneUI 300", Regular = "SamsungOneUI 400", Medium = "SamsungOneUI 500";
        private const int Days = 3;

        private readonly IntPtr _evas;
        private readonly int _w, _h;
        private readonly double _s;
        private readonly string _iconDir, _weatherFile;
        private readonly Action<string> _log;

        private IntPtr _shade, _clock, _date, _temp, _icon, _place, _today;
        private readonly IntPtr[] _dayName = new IntPtr[Days], _dayIcon = new IntPtr[Days], _dayRange = new IntPtr[Days];
        private string _clockText, _dateText, _weatherKey;
        private DateTime _fileTime = DateTime.MinValue, _readAt = DateTime.MinValue;
        private WeatherInfo _weather;

        public InfoOverlay(IntPtr evas, int w, int h, string resDir, string weatherFile, Action<string> log)
        {
            _evas = evas; _w = w; _h = h; _s = h / 1080.0;
            _iconDir = Path.Combine(resDir, "weather");
            _weatherFile = weatherFile;
            _log = log ?? (m => { });
        }

        private int S(double v) { return (int)Math.Round(v * _s); }

        public void Build()
        {
            // A soft dark band at the top keeps white text readable on any photo; the dock's own glass stays at the bottom.
            _shade = Efl.evas_object_image_add(_evas);
            Efl.evas_object_image_file_set(_shade, Path.Combine(Path.GetDirectoryName(_iconDir), "info_shade.png"), null);
            if (Efl.evas_object_image_load_error_get(_shade) == Efl.EvasLoadErrorNone)
            {
                Efl.evas_object_image_filled_set(_shade, true);
                Efl.evas_object_image_smooth_scale_set(_shade, true);
                Efl.evas_object_move(_shade, 0, 0);
                Efl.evas_object_resize(_shade, _w, S(620));
                Efl.evas_object_show(_shade);
            }
            else _log("info: info_shade.png missing");

            _clock = Text(Thin, 200, 255);
            _date = Text(Regular, 46, 235);
            _temp = Text(Light, 132, 255);
            _place = Text(Regular, 40, 235);
            _today = Text(Regular, 34, 205);
            _icon = Icon();
            for (int i = 0; i < Days; i++)
            {
                _dayName[i] = Text(Medium, 32, 225);
                _dayIcon[i] = Icon();
                _dayRange[i] = Text(Regular, 30, 205);
            }
            Efl.evas_object_show(_clock);
            Efl.evas_object_show(_date);
            ShowWeather(false);
        }

        private IntPtr Text(string font, int size, int alpha)
        {
            IntPtr t = Efl.evas_object_text_add(_evas);
            Efl.evas_object_text_font_set(t, font, S(size));
            Efl.evas_object_text_style_set(t, Efl.EvasTextStyleSoftShadow);
            Efl.evas_object_text_shadow_color_set(t, 0, 0, 0, 140);
            Efl.evas_object_color_set(t, alpha, alpha, alpha, alpha);   // premultiplied white
            return t;
        }

        private IntPtr Icon()
        {
            IntPtr img = Efl.evas_object_image_add(_evas);
            Efl.evas_object_image_filled_set(img, true);
            Efl.evas_object_image_smooth_scale_set(img, true);
            return img;
        }

        private static void SetText(IntPtr t, string s) { Efl.evas_object_text_text_set(t, s); }
        private static int Width(IntPtr t) { return Efl.evas_object_text_horiz_advance_get(t); }
        private static int Height(IntPtr t) { return Efl.evas_object_text_vert_advance_get(t); }

        private void ShowWeather(bool on)
        {
            foreach (IntPtr o in new[] { _temp, _icon, _place, _today })
                if (on) Efl.evas_object_show(o); else Efl.evas_object_hide(o);
            for (int i = 0; i < Days; i++)
                foreach (IntPtr o in new[] { _dayName[i], _dayIcon[i], _dayRange[i] })
                    if (!on) Efl.evas_object_hide(o);
        }

        private void SetIcon(IntPtr img, string name, int x, int y, int size)
        {
            Efl.evas_object_image_file_set(img, Path.Combine(_iconDir, name + ".png"), null);
            if (Efl.evas_object_image_load_error_get(img) != Efl.EvasLoadErrorNone) { _log("info: icon missing " + name); Efl.evas_object_hide(img); return; }
            Efl.evas_object_move(img, x, y);
            Efl.evas_object_resize(img, size, size);
            Efl.evas_object_show(img);
        }

        /// <summary>Brings the clock to the minute and the weather to the file; cheap when nothing changed. Called on each show and every few seconds while shown.</summary>
        public void Refresh(DateTime now)
        {
            try
            {
                int left = S(104);
                string c = InfoText.Clock(now), d = InfoText.Date(now);
                if (c != _clockText)
                {
                    _clockText = c;
                    SetText(_clock, c);
                    Efl.evas_object_move(_clock, left, S(46));
                }
                if (d != _dateText)
                {
                    _dateText = d;
                    SetText(_date, d);
                    Efl.evas_object_move(_date, left + S(8), S(46) + S(200) + S(6));
                }
                RefreshWeather(now);
            }
            catch (Exception ex) { _log("info: " + ex.Message); }
        }

        private void RefreshWeather(DateTime now)
        {
            DateTime utc = DateTime.UtcNow;
            if ((utc - _readAt).TotalSeconds >= 30)
            {
                _readAt = utc;
                DateTime t = File.Exists(_weatherFile) ? File.GetLastWriteTimeUtc(_weatherFile) : DateTime.MinValue;
                if (t != _fileTime)
                {
                    _fileTime = t;
                    _weather = t == DateTime.MinValue ? null : WeatherInfo.Parse(File.ReadAllText(_weatherFile));
                    _weatherKey = null;
                }
            }
            var w = _weather;
            bool show = w != null && w.Fresh(utc);
            string key = show ? w.At + "|" + now.Date.ToString("yyyyMMdd") : "none";
            if (key == _weatherKey) return;
            _weatherKey = key;
            ShowWeather(false);
            if (!show) return;

            int right = _w - S(104), icon = S(150), top = S(64);
            SetIcon(_icon, InfoText.Icon(w.Code, w.Day), right - icon, top, icon);
            SetText(_temp, InfoText.Temp(w.Temp));
            Efl.evas_object_move(_temp, right - icon - S(20) - Width(_temp), top + icon / 2 - Height(_temp) / 2);
            Efl.evas_object_show(_temp);

            string cond = InfoText.Condition(w.Code, w.Day);
            SetText(_place, w.Place.Length > 0 && cond.Length > 0 ? w.Place + " · " + cond : w.Place + cond);
            Efl.evas_object_move(_place, right - Width(_place), S(232));
            Efl.evas_object_show(_place);

            WeatherDay today = w.Today(now);
            if (today != null)
            {
                SetText(_today, "Heute " + InfoText.Range(today.Max, today.Min));
                Efl.evas_object_move(_today, right - Width(_today), S(284));
                Efl.evas_object_show(_today);
            }

            var next = w.Next(now, Days);
            int col = S(160), y0 = S(352);
            for (int i = 0; i < next.Count; i++)
            {
                int cx = right - (next.Count - i) * col + col / 2;   // the columns end at the right margin
                SetText(_dayName[i], InfoText.ShortDay(next[i].Date));
                Efl.evas_object_move(_dayName[i], cx - Width(_dayName[i]) / 2, y0);
                Efl.evas_object_show(_dayName[i]);
                int di = S(68);
                SetIcon(_dayIcon[i], InfoText.Icon(next[i].Code, true), cx - di / 2, y0 + S(44), di);
                SetText(_dayRange[i], InfoText.Range(next[i].Max, next[i].Min));
                Efl.evas_object_move(_dayRange[i], cx - Width(_dayRange[i]) / 2, y0 + S(118));
                Efl.evas_object_show(_dayRange[i]);
            }
        }
    }
}
