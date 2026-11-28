using System.Globalization;

namespace Launcher.Core
{
    /// <summary>
    /// The "Reset picture" pill (fork addition, 2026-11-28): Vetro writes it at the end of the apps row, after All apps and Samsung
    /// Home, when the dock state has pictureRefresh on (a line <c>picture  Reset picture  panel:picture-refresh</c>). OK on it closes
    /// the dock and asks the Vetro service on this TV to switch the picture mode to Intelligent and back to Filmmaker Mode, which
    /// clears the stripes a QN90A shows after a long run without a cold boot. The dock never touches the picture itself: the service
    /// does it through the root agent and checks it (dock.js pictureRefresh), so the same reset also runs from the dashboard, a
    /// script or Home Assistant. The service answers at once; nothing waits here.
    /// </summary>
    internal static class PictureRefresh
    {
        public const string Panel = "picture-refresh";

        public static string Command(int port)
        {
            if (port < 1024 || port > 65535) port = 8099;
            return "( /usr/bin/curl -sf -m 5 -X POST 'http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) +
                   "/plugins/launcher/api/picture-refresh' >/dev/null 2>&1 ) &";
        }
    }
}
