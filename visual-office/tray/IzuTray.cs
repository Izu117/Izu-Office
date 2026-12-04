using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Program
{
    internal const string LauncherPath = @"visual-office\Start-VisualOffice.ps1";

    [STAThread]
    private static int Main(string[] args)
    {
        if (Array.IndexOf(args, "--self-test") >= 0) return SelfTest.Run();

        try
        {
            string repo;
            if (!TryGetRepo(args, out repo))
            {
                const string error = "--repo phải trỏ đến một thư mục chứa visual-office\\Start-VisualOffice.ps1.";
                if (Console.OpenStandardError() != Stream.Null || Native.AttachConsole(uint.MaxValue)) Console.Error.WriteLine(error);
                else MessageBox.Show(error, "Izu Office", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            bool show = Array.IndexOf(args, "--show") >= 0;

            // Create the signal first so a second launch can signal during primary startup.
            using (var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\IzuOffice.TrayApp.Show"))
            using (var mutex = new Mutex(false, @"Local\IzuOffice.TrayApp"))
            {
                bool ownsMutex;
                try { ownsMutex = mutex.WaitOne(0); }
                catch (AbandonedMutexException) { ownsMutex = true; }
                if (!ownsMutex)
                {
                    if (show) showSignal.Set();
                    return 0;
                }

                try
                {
                    Native.SetProcessDPIAware();
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var app = new TrayApp(repo, showSignal))
                    {
                        if (show) app.ShowPopup();
                        Application.Run(app);
                    }
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception)
        {
            MessageBox.Show("Không thể khởi động IzuTray.exe.", "Izu Office", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal static bool TryGetRepo(string[] args, out string repo)
    {
        repo = null;
        int index = Array.IndexOf(args, "--repo");
        if (index >= 0 && (index + 1 == args.Length || string.IsNullOrWhiteSpace(args[index + 1]) ||
            args[index + 1].StartsWith("-", StringComparison.Ordinal) ||
            Array.IndexOf(args, "--repo", index + 1) >= 0)) return false;
        try
        {
            string path = Path.GetFullPath(index < 0
                ? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..")
                : args[index + 1]);
            if (!Directory.Exists(path) || !File.Exists(Path.Combine(path, LauncherPath))) return false;
            repo = path;
            return true;
        }
        catch (ArgumentException) { return false; }
        catch (NotSupportedException) { return false; }
        catch (IOException) { return false; }
    }
}

internal static class Json
{
    internal const int Limit = 1024 * 1024;
    private static readonly Regex IsoTimestamp = new Regex(
        @"\A[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})\z");

    internal static JavaScriptSerializer Serializer()
    {
        return new JavaScriptSerializer { MaxJsonLength = Limit, RecursionLimit = 32 };
    }

    internal static Dictionary<string, object> Map(object value)
    {
        return value as Dictionary<string, object>;
    }

    internal static object Get(Dictionary<string, object> map, string key)
    {
        object value;
        return map != null && map.TryGetValue(key, out value) ? value : null;
    }

    internal static string Text(Dictionary<string, object> map, string key)
    {
        return Get(map, key) as string ?? "";
    }

    internal static object[] ArrayOf(Dictionary<string, object> map, string key)
    {
        return Get(map, key) as object[] ?? new object[0];
    }

    internal static DateTimeOffset? Date(Dictionary<string, object> map, string key)
    {
        return ParseDate(Text(map, key));
    }

    internal static DateTimeOffset? IsoDate(Dictionary<string, object> map, string key)
    {
        string text = Text(map, key);
        return IsoTimestamp.IsMatch(text) ? ParseDate(text) : null;
    }

    private static DateTimeOffset? ParseDate(string text)
    {
        DateTimeOffset date;
        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out date)
            ? date.ToUniversalTime() : (DateTimeOffset?)null;
    }
}

internal sealed class AgentRow
{
    internal readonly string Key, Project, Label, Focus, Role;
    internal readonly DateTimeOffset? Started;

    internal AgentRow(string key, string project, string label, string focus, string role, DateTimeOffset? started)
    {
        Key = key;
        Project = project;
        Label = label;
        Focus = focus;
        Role = role;
        Started = started;
    }

    internal long Elapsed(DateTimeOffset now)
    {
        return Started.HasValue ? Math.Max(0, (long)(now - Started.Value).TotalSeconds) : -1;
    }

    public override string ToString()
    {
        return Project + " · " + Label + " · " + Focus;
    }
}

internal sealed class Snapshot
{
    private const int MaxDynamicLanes = 8;
    private static readonly Dictionary<string, string> ProjectNames = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        { "izu", "Izu Office" }, { "cotk", "COTK" }, { "auto", "COTK Auto Bot" },
        { "hoc", "Hốc List" }, { "davinci", "Davinci-edit" }, { "ocr", "OCR" }
    };

    private static readonly HashSet<string> FocusLabels = new HashSet<string>(StringComparer.Ordinal)
    {
        "Đang điều phối", "Đang kiểm chứng", "Đang khảo sát", "Đang soạn thảo", "Đang xử lý",
        "Đang đọc mã", "Đang sửa mã", "Đang chạy lệnh", "Đang gọi tác nhân", "Đang audit"
    };

    // Catalog and registered agent names are display metadata. Reject path, URL, shell and token-shaped values.
    private static readonly Regex DisplayName = new Regex(@"^[\p{L}\p{M}\p{Nd}][\p{L}\p{M}\p{Nd} ._+·()\-]{0,47}$");
    private static readonly Regex SecretShape = new Regex(
        @"(?:\b(?:sk|ghp|gho|github_pat|xox[baprs])[ _-]|\b(?:AKIA|ASIA)[A-Z\d]{16}\b|[A-Za-z0-9_-]{24,}|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex LaneId = new Regex(@"\A[a-z0-9][a-z0-9-]{1,39}\z");
    private static readonly Regex LaneText = new Regex(@"\A[\p{L}\p{N}][\p{L}\p{N} ._·+()\-]*\z");
    private static readonly Regex LaneSecret = new Regex(
        @"\A(?:(?:AKIA|ASIA|AIDA|AROA)[A-Z0-9]{12,}\z|(?:sk|pk|rk|gh[pousr]|xox[abprs]|akia)[-_]|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z|[0-9a-f]{32,}\z)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly HashSet<string> PrototypeKeys = new HashSet<string>(StringComparer.Ordinal)
    {
        "constructor", "__proto__", "prototype", "toString", "valueOf", "hasOwnProperty"
    };
    private static readonly char[] LaneTokenSeparators = { ' ', '(', ')', '·', '+' };

    internal readonly List<AgentRow> Agents = new List<AgentRow>();
    internal readonly HashSet<string> UnverifiedLanePrefixes = new HashSet<string>(StringComparer.Ordinal);
    internal readonly int Projects;
    internal int Gates { get; private set; }
    internal int PartialLanes { get { return UnverifiedLanePrefixes.Count; } }

    private Snapshot(int projects) { Projects = projects; }

    private static string NormalizeDisplay(string text)
    {
        try { return text.Normalize(NormalizationForm.FormC); }
        catch (ArgumentException) { return ""; }
    }

    private static string SafeName(string name, string fallback)
    {
        name = NormalizeDisplay(name);
        return DisplayName.IsMatch(name) && !SecretShape.IsMatch(name) ? name : fallback;
    }

    private static string SafeName(string name, int maxLength)
    {
        name = NormalizeDisplay(name);
        if (name.Length > maxLength || !LaneText.IsMatch(name) || LaneSecret.IsMatch(name) ||
            name.Split(LaneTokenSeparators).Any(token => LaneSecret.IsMatch(token.Trim('.')))) return null;
        return name;
    }

    internal static Snapshot Parse(string json, JavaScriptSerializer serializer)
    {
        var root = Json.Map(serializer.DeserializeObject(json));
        var projects = Json.Map(Json.Get(root, "projects"));
        if (projects == null) throw new FormatException("Missing projects.");

        var names = new Dictionary<string, string>(ProjectNames, StringComparer.Ordinal);
        foreach (object item in Json.ArrayOf(root, "catalog"))
        {
            var project = Json.Map(item);
            string id = Json.Text(project, "id");
            if (id.Length > 0 && !names.ContainsKey(id))
                names[id] = SafeName(Json.Text(project, "name"), "Dự án");
        }

        var snapshot = new Snapshot(projects.Count);
        foreach (var pair in projects.OrderBy(item => item.Key, StringComparer.Ordinal))
        {
            var project = Json.Map(pair.Value);
            var brain = Json.Map(Json.Get(project, "sharedBrain"));
            snapshot.Gates += Json.ArrayOf(brain, "gates").Length;

            string name;
            if (!names.TryGetValue(pair.Key, out name)) name = SafeName(pair.Key, "Dự án");
            string prefix = pair.Key + "\0";
            var lanes = new Dictionary<string, AgentRow>(StringComparer.Ordinal);
            var laneNames = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                { "claude", "Claude · Sonnet" }, { "codex", "Codex · Sol" }
            };
            var canonical = Json.Get(project, "lanes") as object[];
            var canonicalIds = new HashSet<string>(StringComparer.Ordinal);
            int extraSlots = canonical == null ? int.MaxValue
                : MaxDynamicLanes - snapshot.AddCanonicalLanes(canonical, canonicalIds, lanes, laneNames, prefix, name);
            snapshot.AddLegacyLanes(Json.Map(Json.Get(project, "roles")), canonicalIds, extraSlots, lanes, laneNames, prefix, name);

            var delegationKeys = new HashSet<string>(StringComparer.Ordinal);
            var claimedLanes = new HashSet<string>(StringComparer.Ordinal);
            foreach (object item in Json.ArrayOf(project, "delegations"))
            {
                var delegation = Json.Map(item);
                if (Json.Text(delegation, "state") != "running") continue;
                string target = Json.Text(delegation, "target");
                if (target == "sol") target = "codex";
                var started = Json.Date(delegation, "startedAt");
                string id = Json.Text(delegation, "id");
                string key = prefix + "delegation\0" + target + "\0" + id + "\0" + Stamp(started);
                if (!delegationKeys.Add(key)) continue;

                AgentRow lane;
                if (started.HasValue && lanes.TryGetValue(target, out lane) && lane.Started == started &&
                    claimedLanes.Add(lane.Key)) continue;

                string label;
                if (!laneNames.TryGetValue(target, out label)) label = "Tác nhân được giao";
                snapshot.Agents.Add(new AgentRow(key, name, label, "Đang thực hiện việc được giao", "delegation", started));
            }
        }
        return snapshot;
    }

    private int AddCanonicalLanes(object[] items, HashSet<string> ids, Dictionary<string, AgentRow> lanes,
        Dictionary<string, string> names, string prefix, string project)
    {
        int extras = 0;
        foreach (object item in items)
        {
            var data = Json.Map(item);
            if (data == null || data.Keys.Any(PrototypeKeys.Contains)) continue;
            string id = Json.Text(data, "id"), kind = Json.Text(data, "kind"), status = Json.Text(data, "status");
            if (!LaneId.IsMatch(id) || PrototypeKeys.Contains(id) || ids.Contains(id)) continue;
            bool core = id == "neon" || id == "claude" || id == "codex";
            bool ide = kind == "ide";
            bool partial = Equals(Json.Get(data, "partial"), true);
            bool takesSlot = !core && !(ide && status == "unknown" && partial);
            if (core != (kind == "core") || ide != (id == "cursor") || (takesSlot && extras >= MaxDynamicLanes)) continue;
            if ((kind == "model") != id.StartsWith("model-", StringComparison.Ordinal) ||
                (kind == "parallel" && !id.StartsWith("codex-slot-", StringComparison.Ordinal))) continue;

            string actualProvider = Json.Text(data, "provider");
            string provider = null, role;
            bool validProvider;
            switch (kind)
            {
                case "core":
                    provider = id == "neon" ? "antigravity" : id;
                    role = id == "neon" ? "Điều phối" : id == "claude" ? "Lead Coder" : "Backend & Audit";
                    validProvider = actualProvider == provider;
                    break;
                case "parallel": provider = "codex"; role = "Luồng song song"; validProvider = actualProvider == provider; break;
                case "model": role = "Model động"; validProvider = actualProvider == "codex" || actualProvider == "antigravity"; break;
                case "external": provider = "external"; role = "Tác nhân ngoài"; validProvider = actualProvider == provider; break;
                case "ide": provider = "cursor"; role = "IDE Agent"; validProvider = actualProvider == provider; break;
                default: continue;
            }
            bool running = status == "running";
            string label = SafeName(Json.Text(data, "name"), 48), shortName = SafeName(Json.Text(data, "short"), 16);
            if ((!running && status != "recent" && status != "quiet" && status != "unknown") ||
                !Equals(Json.Get(data, "active"), running) || !validProvider ||
                NormalizeDisplay(Json.Text(data, "role")) != role ||
                label == null || shortName == null) continue;
            if (ide && (label != "Cursor · Agent" || shortName != "Cursor" ||
                (!running && status != "recent" && !(status == "unknown" && partial)))) continue;

            ids.Add(id);
            if (takesSlot) extras++;
            names[id] = label;
            if (status == "unknown" || partial)
                UnverifiedLanePrefixes.Add(LanePrefix(prefix, id));
            if (running) AddLane(lanes, prefix, project, id, label, data, Json.IsoDate(data, "startedAt"), "activity", "focus");
        }
        return extras;
    }

    private void AddLegacyLanes(Dictionary<string, object> roles, HashSet<string> canonicalIds, int extraSlots,
        Dictionary<string, AgentRow> lanes, Dictionary<string, string> names, string prefix, string project)
    {
        if (!canonicalIds.Contains("neon"))
        {
            var neon = Json.Map(Json.Get(roles, "neon"));
            if (Equals(Json.Get(neon, "partial"), true)) UnverifiedLanePrefixes.Add(LanePrefix(prefix, "neon"));
            AddLegacyLane(lanes, prefix, project, "neon", "Antigravity · Neon", neon);
        }
        if (!canonicalIds.Contains("claude"))
        {
            var claude = Json.Map(Json.Get(roles, "claude"));
            if (Json.Text(claude, "model").IndexOf("opus", StringComparison.OrdinalIgnoreCase) >= 0)
                names["claude"] = "Claude · Opus";
            AddLegacyLane(lanes, prefix, project, "claude", names["claude"], claude);
        }
        if (!canonicalIds.Contains("codex"))
            AddLegacyLane(lanes, prefix, project, "codex", names["codex"], Json.Map(Json.Get(roles, "codex")));
        foreach (object item in Json.ArrayOf(roles, "extras"))
        {
            if (extraSlots == 0) break;
            var extra = Json.Map(item);
            string id = Json.Text(extra, "id");
            if (id.Length == 0 || id == "neon" || names.ContainsKey(id)) continue;
            string label = SafeName(Json.Text(extra, "name"), "Tác nhân ngoài");
            names.Add(id, label);
            extraSlots--;
            AddLegacyLane(lanes, prefix, project, id, label, extra);
        }
    }

    private void AddLegacyLane(Dictionary<string, AgentRow> lanes, string prefix, string project, string role, string label,
        Dictionary<string, object> data)
    {
        object workers = Json.Get(data, "workers");
        if (!Equals(Json.Get(data, "active"), true) && (!(workers is int) || (int)workers <= 0)) return;
        AddLane(lanes, prefix, project, role, label, data, Json.Date(data, "startedAt"), "focus", "activity");
    }

    private void AddLane(Dictionary<string, AgentRow> lanes, string prefix, string project, string role, string label,
        Dictionary<string, object> data, DateTimeOffset? started, string first, string second)
    {
        string focus = NormalizeDisplay(Json.Text(data, first));
        if (!FocusLabels.Contains(focus)) focus = NormalizeDisplay(Json.Text(data, second));
        if (!FocusLabels.Contains(focus)) focus = "Đang xử lý";
        var row = new AgentRow(LanePrefix(prefix, role) + Stamp(started), project, label, focus, role, started);
        lanes.Add(role, row);
        Agents.Add(row);
    }

    private static string LanePrefix(string prefix, string id) { return prefix + id + "\0"; }

    internal bool IsUnverifiedLaneKey(string key)
    {
        return UnverifiedLanePrefixes.Count > 0 && UnverifiedLanePrefixes.Contains(key.Substring(0, key.LastIndexOf('\0') + 1));
    }

    private static long Stamp(DateTimeOffset? started) { return started.HasValue ? started.Value.UtcTicks : 0; }
}

internal sealed class AlertLedger
{
    private readonly HashSet<string> watchdog = new HashSet<string>(StringComparer.Ordinal);
    private bool occupied;
    private int stops;
    internal bool HasWatchdog { get { return watchdog.Count > 0; } }
    internal bool FreshWatchdog { get; private set; }

    internal List<string> Update(Snapshot snapshot, ServerMode mode, int unexpectedStops, DateTimeOffset now, bool muted,
        bool stale = false)
    {
        FreshWatchdog = false;
        var alerts = new List<string>();
        if (mode != ServerMode.Unknown)
        {
            if (mode == ServerMode.Occupied && !occupied) alerts.Add("Cổng 4173 đang bận.");
            occupied = mode == ServerMode.Occupied;
        }
        if (unexpectedStops != stops) alerts.Add("Máy chủ Izu Office đã dừng đột ngột.");
        stops = unexpectedStops;

        if (snapshot != null && !stale)
        {
            var overdue = new HashSet<string>(snapshot.Agents
                .Where(row => row.Role != "neon" && row.Elapsed(now) >= 300 && !snapshot.IsUnverifiedLaneKey(row.Key))
                .Select(row => row.Key), StringComparer.Ordinal);
            watchdog.RemoveWhere(key => !overdue.Contains(key) && !snapshot.IsUnverifiedLaneKey(key));
            int fresh = overdue.Count(key => watchdog.Add(key));
            FreshWatchdog = fresh > 0;
            if (fresh == 1) alerts.Add("Có tác nhân chạy quá 5 phút. Bấm để mở Izu Office.");
            if (fresh > 1) alerts.Add(fresh + " tác nhân chạy quá 5 phút. Bấm để mở Izu Office.");
        }
        if (muted) alerts.Clear();
        return alerts;
    }
}

internal sealed class TrayPreferences
{
    internal bool Muted, HudPinned, HudExpanded;
    internal bool HudAutoDim = true;
    internal int? HudX, HudY;

    internal TrayPreferences Copy() { return (TrayPreferences)MemberwiseClone(); }
}

internal static class TrayState
{
    internal static bool Read(string path) { return ReadPreferences(path).Muted; }

    internal static TrayPreferences ReadPreferences(string path)
    {
        try
        {
            var map = Json.Map(Json.Serializer().DeserializeObject(File.ReadAllText(path)));
            object x = Json.Get(map, "hudX"), y = Json.Get(map, "hudY");
            bool placed = x is int && y is int;
            return new TrayPreferences
            {
                Muted = Equals(Json.Get(map, "muted"), true),
                HudPinned = Equals(Json.Get(map, "hudPinned"), true),
                HudExpanded = Equals(Json.Get(map, "hudExpanded"), true),
                HudAutoDim = !Equals(Json.Get(map, "hudAutoDim"), false),
                HudX = placed ? (int?)(int)x : null,
                HudY = placed ? (int?)(int)y : null
            };
        }
        catch (IOException) { return new TrayPreferences(); }
        catch (UnauthorizedAccessException) { return new TrayPreferences(); }
        catch (ArgumentException) { return new TrayPreferences(); }
        catch (InvalidOperationException) { return new TrayPreferences(); }
    }

    internal static void Write(string path, bool muted)
    {
        var preferences = ReadPreferences(path);
        preferences.Muted = muted;
        Write(path, preferences);
    }

    internal static void Write(string path, TrayPreferences preferences)
    {
        string json = Json.Serializer().Serialize(new Dictionary<string, object>
        {
            { "muted", preferences.Muted }, { "hudPinned", preferences.HudPinned },
            { "hudExpanded", preferences.HudExpanded }, { "hudAutoDim", preferences.HudAutoDim },
            { "hudX", preferences.HudX }, { "hudY", preferences.HudY }
        });
        string temp = path + ".tmp";
        try
        {
            File.WriteAllText(temp, json, new UTF8Encoding(false));
            const int replaceExisting = 1;
            if (!Native.MoveFileEx(temp, path, replaceExisting)) throw new IOException("Cannot replace tray state.");
        }
        finally { File.Delete(temp); }
    }
}

internal enum ServerMode { Unknown, Off, Running, Occupied, Starting }
internal enum ServerAction { None, Start, Stop, Restart, StopAndExit }

internal static class Native
{
    [DllImport("user32.dll")]
    internal static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    internal static extern bool DestroyIcon(IntPtr icon);

    [DllImport("user32.dll")]
    internal static extern IntPtr SendMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    internal static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    internal static extern short GetAsyncKeyState(int key);

    [DllImport("iphlpapi.dll")]
    internal static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int family, int tableClass, uint reserved);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    internal static extern IntPtr CommandLineToArgvW(string command, out int count);

    [DllImport("kernel32.dll")]
    internal static extern IntPtr LocalFree(IntPtr memory);

    [DllImport("kernel32.dll")]
    internal static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll")]
    internal static extern bool AttachConsole(uint processId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    internal static extern bool MoveFileEx(string source, string target, int flags);
}

internal sealed class Listener
{
    private static readonly Regex AbsoluteWindowsPath = new Regex(
        @"\A(?:[A-Za-z]:[\\/]|\\\\(?!\.{1,2}\\)[^\\/?*:]+\\(?!\.{1,2}(?:[\\/]|\z))[^\\/?*:]+(?=[\\/]|\z))");

    internal readonly ServerMode Mode;
    internal readonly int Pid;

    internal Listener(ServerMode mode, int pid = 0) { Mode = mode; Pid = pid; }

    internal static Listener Inspect(string vite)
    {
        var bound = ReadPort();
        if (bound.Pid != 0 && IsVite(bound.Pid, vite)) return new Listener(ServerMode.Running, bound.Pid);
        return new Listener(bound.Mode);
    }

    internal static bool Stop(int expectedPid, string vite, Action terminating)
    {
        var bound = ReadPort();
        if (bound.Mode == ServerMode.Off) return true;
        if (expectedPid == 0 || bound.Pid != expectedPid) return false;
        using (var process = Process.GetProcessById(bound.Pid))
        {
            // A held process handle pins the original process object through the WMI and listener rechecks.
            IntPtr handle = process.Handle;
            if (process.HasExited || !IsVite(bound.Pid, vite) || ReadPort().Pid != bound.Pid) return false;
            if (!Native.TerminateProcess(handle, 1)) return false;
            terminating();
            return process.WaitForExit(2500);
        }
    }

    internal static bool IsViteCommand(string name, string command, string vite)
    {
        if (!string.Equals(name, "node.exe", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(command)) return false;
        int count;
        IntPtr argv = Native.CommandLineToArgvW(command, out count);
        if (argv == IntPtr.Zero) return false;
        try
        {
            if (count < 4) return false;
            string script = Argument(argv, 1);
            if (!IsFullyQualifiedWindowsPath(script) || !string.Equals(Path.GetFullPath(script), vite, StringComparison.OrdinalIgnoreCase))
                return false;

            int portOptions = 0;
            for (int i = 2; i < count; i++)
            {
                string arg = Argument(argv, i);
                if (arg == "--") break;
                if (arg.StartsWith("--port=", StringComparison.Ordinal)) return false;
                if (arg != "--port") continue;
                if (++portOptions > 1 || ++i == count || Argument(argv, i) != "4173") return false;
            }
            return portOptions == 1;
        }
        catch (ArgumentException) { return false; }
        catch (NotSupportedException) { return false; }
        catch (IOException) { return false; }
        finally { Native.LocalFree(argv); }
    }

    internal static bool IsFullyQualifiedWindowsPath(string path)
    {
        return path != null && AbsoluteWindowsPath.IsMatch(path);
    }

    private static string Argument(IntPtr argv, int i)
    {
        return Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));
    }

    private static bool IsVite(int pid, string vite)
    {
        var options = new EnumerationOptions { Timeout = TimeSpan.FromSeconds(2), ReturnImmediately = true };
        using (var search = new ManagementObjectSearcher(new ManagementScope(@"root\cimv2"),
            new ObjectQuery("SELECT Name, CommandLine FROM Win32_Process WHERE ProcessId=" + pid), options))
        using (var results = search.Get())
        {
            foreach (ManagementBaseObject item in results)
                using (item) return IsViteCommand(item["Name"] as string, item["CommandLine"] as string, vite);
        }
        return false;
    }

    internal static Listener ReadPort(int port = 4173)
    {
        var exact = new HashSet<int>();
        bool wildcard = CollectListeners(2, port, exact) | CollectListeners(23, port, exact);
        if (exact.Count == 1) return new Listener(ServerMode.Occupied, exact.First());
        return new Listener(exact.Count > 0 || wildcard ? ServerMode.Occupied : ServerMode.Off);
    }

    private static bool CollectListeners(int family, int port, HashSet<int> exact)
    {
        // TCP_TABLE_OWNER_PID_LISTENER = 3. Native rows have only byte arrays and 32-bit fields.
        const uint insufficientBuffer = 122;
        int size = 0;
        uint result = Native.GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 3, 0);
        while (result == insufficientBuffer && size >= 4 && size <= 16 * 1024 * 1024)
        {
            IntPtr table = Marshal.AllocHGlobal(size);
            try
            {
                result = Native.GetExtendedTcpTable(table, ref size, false, family, 3, 0);
                if (result != 0) continue;
                bool wildcard = false;
                bool v4 = family == 2;
                int stride = v4 ? 24 : 56;
                int count = Marshal.ReadInt32(table);
                for (int row = 4, i = 0; i < count && row <= size - stride; i++, row += stride)
                {
                    int portOffset = row + (v4 ? 8 : 20);
                    int localPort = (Marshal.ReadByte(table, portOffset) << 8) | Marshal.ReadByte(table, portOffset + 1);
                    if (localPort != port) continue;

                    if (v4)
                    {
                        int address = Marshal.ReadInt32(table, row + 4);
                        if (address == 0x0100007f) exact.Add(Marshal.ReadInt32(table, row + 20));
                        if (address == 0) wildcard = true;
                    }
                    else
                    {
                        long first = Marshal.ReadInt64(table, row);
                        long second = Marshal.ReadInt64(table, row + 8);
                        if (first == 0 && (second == 0 || second == 0x00000000ffff0000L || second == 0x0100007fffff0000L))
                            wildcard = true;
                    }
                }
                return wildcard;
            }
            finally { Marshal.FreeHGlobal(table); }
        }
        if (family == 23 && result == 50) return false; // IPv6 support can be disabled.
        throw new InvalidOperationException("Unable to check port ownership.");
    }
}

internal sealed class ServerReading
{
    internal readonly ServerMode Mode;
    internal readonly int UnexpectedStops;
    internal readonly string Notice;

    internal ServerReading(ServerMode mode, int unexpectedStops, string notice)
    {
        Mode = mode;
        UnexpectedStops = unexpectedStops;
        Notice = notice;
    }
}

internal sealed class ServerMonitor : IDisposable
{
    internal const string StartFailure = "Không khởi động được máy chủ. Xem desktop-control.err.log trong thư mục lab.";
    private readonly string repo, vite;
    private readonly Func<Listener> inspect;
    private readonly Telemetry telemetry;
    private readonly Thread thread;
    private readonly object sync = new object();
    private readonly AutoResetEvent wake = new AutoResetEvent(false);
    private volatile bool closing;
    private int command;
    private Process launcher;
    private Stopwatch launching;
    private bool wasRunning;
    private int unexpectedStops;
    private string notice = "";
    internal volatile bool ExitRequested;
    internal volatile ServerReading Reading = new ServerReading(ServerMode.Unknown, 0, "");

    internal ServerMonitor(string repo, Telemetry telemetry, Func<Listener> inspect = null)
    {
        this.repo = repo;
        this.telemetry = telemetry;
        vite = Path.Combine(repo, @"runs\phase3a-lab\app\node_modules\vite\bin\vite.js");
        this.inspect = inspect ?? delegate { return Listener.Inspect(vite); };
        thread = new Thread(Work) { IsBackground = true, Name = "Izu server control" };
        thread.Start();
    }

    internal bool Busy { get { return Volatile.Read(ref command) != 0; } }

    internal void Request(ServerAction action)
    {
        lock (sync)
            if (!closing && Interlocked.CompareExchange(ref command, (int)action, 0) == 0) wake.Set();
    }

    internal Listener Inspect()
    {
        try { return inspect(); }
        catch (Exception) { return new Listener(ServerMode.Unknown); }
    }

    private void Work()
    {
        try
        {
            while (!closing)
            {
                var action = (ServerAction)Volatile.Read(ref command);
                var mode = Observe(action);
                if (action != ServerAction.None) Interlocked.Exchange(ref command, 0);
                wake.WaitOne(mode == ServerMode.Starting ? 750 : 3000);
            }
        }
        finally
        {
            if (launcher != null) launcher.Dispose();
            lock (sync) wake.Dispose();
        }
    }

    private ServerMode Observe(ServerAction action)
    {
        if (action != ServerAction.None)
        {
            notice = "";
            try { Act(action); }
            catch (Exception) { notice = "Không thể điều khiển máy chủ. Vui lòng thử lại."; }
        }

        Listener bound = Inspect();

        ServerMode mode = bound.Mode;
        if (bound.Mode == ServerMode.Off && wasRunning)
        {
            unexpectedStops++;
            wasRunning = false;
        }
        else if (bound.Mode == ServerMode.Running) wasRunning = true;
        else if (bound.Mode == ServerMode.Occupied) wasRunning = false;

        if (launcher != null)
        {
            if (bound.Mode == ServerMode.Running || launcher.HasExited)
            {
                if (bound.Mode != ServerMode.Running)
                    notice = StartFailure;
                launcher.Dispose();
                launcher = null;
            }
            else if (bound.Mode == ServerMode.Off)
            {
                mode = ServerMode.Starting;
                if (launching.ElapsedMilliseconds >= 30000) notice = "Máy chủ đang khởi động lâu hơn dự kiến.";
            }
        }
        telemetry.SetServer(bound.Pid);
        Reading = new ServerReading(mode, unexpectedStops, notice);
        return mode;
    }

    private void Act(ServerAction action)
    {
        if (launcher != null || closing) return;
        if (action == ServerAction.Start)
        {
            Start();
            return;
        }

        var current = Inspect();
        if (current.Mode == ServerMode.Off && action == ServerAction.Restart)
        {
            notice = "Máy chủ đã tắt. Dùng Bật server để mở lại.";
            return;
        }
        if (current.Mode != ServerMode.Off &&
            (current.Mode != ServerMode.Running ||
            !Listener.Stop(current.Pid, vite, delegate { wasRunning = false; telemetry.SetServer(0); })))
        {
            notice = "Chưa xác nhận máy chủ Izu Office đã dừng.";
            return;
        }
        wasRunning = false;
        if (action == ServerAction.Restart) Start();
        if (action == ServerAction.StopAndExit) ExitRequested = true;
    }

    private void Start()
    {
        if (closing) return;
        if (Inspect().Mode != ServerMode.Off)
        {
            notice = "Chỉ có thể bật máy chủ khi cổng 4173 trống.";
            return;
        }
        try
        {
            launcher = StartLauncher(repo);
            launching = Stopwatch.StartNew();
        }
        catch (Exception) { notice = StartFailure; }
    }

    internal static Process StartLauncher(string repo)
    {
        string lab = Path.Combine(repo, @"runs\phase3a-lab");
        Directory.CreateDirectory(lab);
        // Redirect native handles so Windows PowerShell does not turn native stderr into terminating errors.
        // The shell and its descendants own the handles independently of the tray.
        const string script = "$ErrorActionPreference = 'Stop'; Set-Location -LiteralPath $env:IZU_TRAY_LAUNCH_REPO; " +
            "& $env:IZU_TRAY_LAUNCH_SCRIPT; exit $LASTEXITCODE";
        var start = new ProcessStartInfo
        {
            FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
            Arguments = "/d /v:off /s /c \"\"%IZU_TRAY_LAUNCH_PS%\" -NoProfile -NonInteractive -Command \"" +
                script + "\" 1>\"%IZU_TRAY_LAUNCH_LOGS%\\desktop-control.out.log\" 2>\"%IZU_TRAY_LAUNCH_LOGS%\\desktop-control.err.log\"\"",
            WorkingDirectory = Environment.SystemDirectory,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_PS"] =
            Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_REPO"] = repo;
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_SCRIPT"] = Path.Combine(repo, Program.LauncherPath);
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_LOGS"] = lab;
        return Process.Start(start);
    }

    public void Dispose()
    {
        lock (sync)
        {
            if (closing) return;
            closing = true;
            wake.Set();
        }
        thread.Join(3500);
    }
}

internal struct TelemetryReading
{
    internal readonly Snapshot Snapshot;
    internal readonly bool IsStale;

    internal TelemetryReading(Snapshot snapshot, bool isStale)
    {
        Snapshot = snapshot;
        IsStale = isStale;
    }
}

internal sealed class Telemetry : IDisposable
{
    internal const string BaseUrl = "http://127.0.0.1:4173";
    private readonly object sync = new object();
    private readonly AutoResetEvent wake = new AutoResetEvent(false);
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly string baseUrl;
    private readonly int sseStaleMilliseconds, staleAfterMilliseconds;
    private readonly Action updated;
    private readonly System.Threading.Timer staleDeadline;
    private readonly JavaScriptSerializer serializer = Json.Serializer();
    private readonly Thread thread;
    private HttpWebRequest request;
    private bool closing;
    private int serverPid, generation;
    private Snapshot snapshot;
    private long receivedAt;

    internal Telemetry(string baseUrl = BaseUrl, int sseStaleMilliseconds = 10000, int staleAfterMilliseconds = 20000,
        Action updated = null)
    {
        this.baseUrl = baseUrl;
        this.sseStaleMilliseconds = sseStaleMilliseconds;
        this.staleAfterMilliseconds = staleAfterMilliseconds;
        this.updated = updated;
        if (updated != null)
            staleDeadline = new System.Threading.Timer(OnStaleDeadline, null, Timeout.Infinite, Timeout.Infinite);
        thread = new Thread(Work) { IsBackground = true, Name = "Izu telemetry" };
        thread.Start();
    }

    internal TelemetryReading Reading
    {
        get
        {
            lock (sync)
                return new TelemetryReading(snapshot, snapshot != null && clock.ElapsedMilliseconds - receivedAt > staleAfterMilliseconds);
        }
    }

    internal void SetServer(int pid)
    {
        HttpWebRequest abort;
        bool hadSnapshot;
        lock (sync)
        {
            if (closing || serverPid == pid) return;
            serverPid = pid;
            generation++;
            hadSnapshot = snapshot != null;
            snapshot = null;
            receivedAt = 0;
            if (staleDeadline != null) staleDeadline.Change(Timeout.Infinite, Timeout.Infinite);
            abort = request;
            wake.Set();
        }
        if (abort != null) abort.Abort();
        if (hadSnapshot && updated != null) updated();
    }

    private void Work()
    {
        try { Watch(); }
        finally { lock (sync) wake.Dispose(); }
    }

    private void Watch()
    {
        var backoff = new[] { 3000, 5000, 10000 };
        while (true)
        {
            int epoch, pid;
            lock (sync)
            {
                if (closing) return;
                epoch = generation;
                pid = serverPid;
            }
            if (pid == 0)
            {
                wake.WaitOne();
                continue;
            }

            int attempt = 0;
            long retryAt = 0, pollAt = 0;
            while (IsCurrent(epoch))
            {
                long now = clock.ElapsedMilliseconds;
                if (now >= retryAt)
                {
                    bool sawSnapshot = false;
                    Fetch(epoch, true, ref sawSnapshot);
                    if (sawSnapshot) attempt = 0;
                    retryAt = clock.ElapsedMilliseconds + backoff[attempt];
                    attempt = Math.Min(attempt + 1, backoff.Length - 1);
                }
                else if (now >= pollAt)
                {
                    bool sawSnapshot = false;
                    pollAt = now + 3000;
                    Fetch(epoch, false, ref sawSnapshot);
                }
                else wake.WaitOne((int)(Math.Min(retryAt, pollAt) - now));
            }
        }
    }

    private bool IsCurrent(int epoch)
    {
        lock (sync) return !closing && generation == epoch;
    }

    private bool Publish(int epoch, string payload)
    {
        var parsed = Snapshot.Parse(payload, serializer);
        lock (sync)
        {
            if (closing || generation != epoch) return false;
            snapshot = parsed;
            receivedAt = clock.ElapsedMilliseconds;
            if (staleDeadline != null) staleDeadline.Change((long)staleAfterMilliseconds + 1, Timeout.Infinite);
        }
        if (updated != null) updated();
        return true;
    }

    private void OnStaleDeadline(object state)
    {
        lock (sync)
        {
            if (closing || snapshot == null) return;
            // A queued deadline can run after Publish has refreshed the reading.
            long remaining = staleAfterMilliseconds - (clock.ElapsedMilliseconds - receivedAt);
            if (remaining >= 0)
            {
                staleDeadline.Change(remaining + 1, Timeout.Infinite);
                return;
            }
        }
        updated();
    }

    private void Fetch(int epoch, bool stream, ref bool sawSnapshot)
    {
        var http = (HttpWebRequest)WebRequest.Create(baseUrl + (stream ? "/__izu/stream" : "/__izu/watch"));
        http.Proxy = null;
        http.KeepAlive = true;
        http.AllowAutoRedirect = false;
        http.Timeout = 3000;
        http.ReadWriteTimeout = stream ? Math.Max(1000, sseStaleMilliseconds) : 3000;
        http.Accept = stream ? "text/event-stream" : "application/json";
        lock (sync)
        {
            if (closing || generation != epoch) return;
            request = http;
        }

        try
        {
            using (var response = (HttpWebResponse)http.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK ||
                    !response.ContentType.StartsWith(http.Accept, StringComparison.OrdinalIgnoreCase)) return;
                using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    if (stream) ReadStreamWithDeadline(http, reader, epoch, ref sawSnapshot);
                    else sawSnapshot = Publish(epoch, ReadPayload(reader));
                }
            }
        }
        catch (WebException ex) { if (ex.Response != null) ex.Response.Dispose(); }
        catch (IOException) { }
        catch (FormatException) { }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        finally
        {
            lock (sync) request = null;
        }
    }

    private void ReadStreamWithDeadline(HttpWebRequest http, StreamReader reader, int epoch, ref bool sawSnapshot)
    {
        long startedAt = clock.ElapsedMilliseconds;
        System.Threading.Timer deadline = null;
        deadline = new System.Threading.Timer(delegate
        {
            lock (sync)
            {
                if (deadline == null || closing || generation != epoch) return;
                long remaining = sseStaleMilliseconds - (clock.ElapsedMilliseconds - Math.Max(startedAt, receivedAt));
                if (remaining > 0)
                {
                    deadline.Change((int)remaining, Timeout.Infinite);
                    return;
                }
            }
            http.Abort();
        }, null, Timeout.Infinite, Timeout.Infinite);
        try
        {
            deadline.Change(sseStaleMilliseconds, Timeout.Infinite);
            ReadStream(reader, epoch, ref sawSnapshot);
        }
        finally
        {
            lock (sync)
            {
                deadline.Dispose();
                deadline = null;
            }
            http.Abort();
        }
    }

    private static string ReadPayload(StreamReader reader)
    {
        var text = new StringBuilder();
        var chunk = new char[4096];
        int count;
        while ((count = reader.Read(chunk, 0, chunk.Length)) > 0)
        {
            if (text.Length + count > Json.Limit) throw new FormatException("Telemetry is too large.");
            text.Append(chunk, 0, count);
        }
        return text.ToString();
    }

    private void ReadStream(StreamReader reader, int epoch, ref bool sawSnapshot)
    {
        var chunk = new char[4096];
        var line = new StringBuilder();
        var data = new StringBuilder();
        string eventName = "";
        bool skipLf = false;
        int count;
        while (IsCurrent(epoch) && (count = reader.Read(chunk, 0, chunk.Length)) > 0)
        {
            int offset = 0;
            while (offset < count)
            {
                if (skipLf)
                {
                    skipLf = false;
                    if (chunk[offset] == '\n') { offset++; continue; }
                }

                int start = offset;
                while (offset < count && chunk[offset] != '\r' && chunk[offset] != '\n') offset++;
                int length = offset - start;
                if (line.Length + length > Json.Limit) throw new FormatException("SSE line is too large.");
                line.Append(chunk, start, length);
                if (offset == count) break;
                skipLf = chunk[offset++] == '\r';

                if (line.Length == 0)
                {
                    if (data.Length > 0 && (eventName == "snapshot" || eventName.Length == 0))
                        sawSnapshot |= Publish(epoch, data.ToString());
                    data.Clear();
                    eventName = "";
                    continue;
                }

                string field = line.ToString(0, Math.Min(6, line.Length));
                if (field == "event:") eventName = line.ToString(6, line.Length - 6).Trim();
                else if (field.StartsWith("data:", StringComparison.Ordinal))
                {
                    int valueStart = field == "data: " ? 6 : 5;
                    int valueLength = line.Length - valueStart;
                    int separator = data.Length == 0 ? 0 : 1;
                    if (data.Length + separator + valueLength > Json.Limit) throw new FormatException("SSE event is too large.");
                    if (separator != 0) data.Append('\n');
                    data.Append(line.ToString(valueStart, valueLength));
                }
                line.Clear();
            }
        }
    }

    public void Dispose()
    {
        HttpWebRequest abort;
        lock (sync)
        {
            if (closing) return;
            closing = true;
            if (staleDeadline != null) staleDeadline.Dispose();
            abort = request;
            wake.Set();
        }
        if (abort != null) abort.Abort();
        thread.Join(3500);
    }
}

internal static class Theme
{
    internal static readonly Color Background = Color.FromArgb(0x0F, 0x16, 0x14);
    internal static readonly Color Card = Color.FromArgb(0x15, 0x1F, 0x1C);
    internal static readonly Color Border = Color.FromArgb(0x26, 0x37, 0x32);
    internal static readonly Color Primary = Color.FromArgb(0xE7, 0xF0, 0xEB);
    internal static readonly Color Muted = Color.FromArgb(0x8D, 0xA0, 0x97);
    internal static readonly Color Slate = Color.FromArgb(0x7F, 0x93, 0x8A);
    internal static readonly Color Brass = Color.FromArgb(0xD4, 0x9A, 0x2A);
    internal static readonly Color Green = Color.FromArgb(0x34, 0xD3, 0x99);
    internal static readonly Color Blue = Color.FromArgb(0x60, 0xA5, 0xFA);
    internal static readonly Color Cyan = Color.FromArgb(0x22, 0xD3, 0xEE);
    internal static readonly Color Amber = Color.FromArgb(0xF5, 0x9E, 0x0B);
    internal static readonly Color Red = Color.FromArgb(0xF8, 0x51, 0x49);

    internal static Color AgentAccent(string role)
    {
        switch (role)
        {
            case "neon": return Brass;
            case "claude": return Green;
            case "codex": return Blue;
            default: return Cyan;
        }
    }

    internal static string Status(ServerMode mode)
    {
        switch (mode)
        {
            case ServerMode.Running: return "Đang chạy · :4173";
            case ServerMode.Off: return "Đã tắt";
            case ServerMode.Occupied: return "Cổng 4173 đang bận";
            case ServerMode.Starting: return "Đang khởi động…";
            default: return "Chưa rõ trạng thái";
        }
    }

    internal static string Tooltip(ServerMode mode, int active, bool overdue)
    {
        string title = "Izu Office · " + Status(mode);
        if (active > 0) title += " · " + active + " tác nhân";
        if (overdue) title += " · 5p+";
        return title.Length <= 63 ? title : title.Substring(0, 63);
    }

    internal static Color Tone(ServerMode mode, bool active, bool overdue)
    {
        if (mode == ServerMode.Occupied) return Red;
        if (overdue || mode == ServerMode.Starting) return Amber;
        if (mode == ServerMode.Running) return active ? Blue : Green;
        return Slate;
    }
}

internal sealed class TrayIconImage : IDisposable
{
    private readonly IntPtr handle;
    internal readonly Icon Icon;
    private int disposed;

    internal TrayIconImage(Color tone, int size)
    {
        using (var bitmap = new Bitmap(size, size))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var fill = new SolidBrush(Theme.Background))
        using (var pen = new Pen(tone, 1.3f))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.ScaleTransform(size / 16f, size / 16f);
            graphics.FillEllipse(fill, 0.75f, 0.75f, 14.5f, 14.5f);
            graphics.DrawEllipse(pen, 1.4f, 1.4f, 13.2f, 13.2f);
            pen.StartCap = LineCap.Round;
            pen.EndCap = LineCap.Round;
            pen.LineJoin = LineJoin.Round;
            graphics.DrawLines(pen, new[] { new PointF(3.8f, 8.5f), new PointF(6, 8.5f),
                new PointF(7.7f, 5.5f), new PointF(9.1f, 10.6f), new PointF(10.4f, 8), new PointF(12.2f, 8) });
            handle = bitmap.GetHicon();
        }

        try { Icon = Icon.FromHandle(handle); }
        catch
        {
            Native.DestroyIcon(handle);
            throw;
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        try { Icon.Dispose(); }
        finally { Native.DestroyIcon(handle); }
    }
}

internal sealed class Popup : Form
{
    private const string StaleNotice = "Dữ liệu theo dõi đã cũ (>20s) — đang kết nối lại…";
    private readonly Font bodyFont = new Font("Segoe UI", 9f);
    private readonly Font boldFont = new Font("Segoe UI", 9f, FontStyle.Bold);
    private readonly Font titleFont = new Font("Segoe UI", 13f, FontStyle.Bold);
    private readonly Label header, status, summary, empty, notice;
    private readonly Button mute, map, power, restart;
    private readonly ListBox rows;
    private readonly float zoom;
    private Snapshot displayed;
    private DateTimeOffset now;
    private long deactivatedAt = -1000;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private int disposed;

    internal Popup(Action toggleMute, Action openMap, Action togglePower, Action restartServer)
    {
        using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) zoom = graphics.DpiX / 96f;
        AutoScaleMode = AutoScaleMode.None;
        Text = "Izu Office";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Theme.Background;
        Font = bodyFont;
        DoubleBuffered = true;

        SuspendLayout();
        header = MakeLabel("IZU OFFICE", Theme.Primary);
        header.Font = titleFont;
        status = MakeLabel("", Theme.Muted);
        status.BackColor = Theme.Card;
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.Font = boldFont;
        mute = MakeButton("Tắt chuông", toggleMute);
        summary = MakeLabel("", Theme.Muted);
        empty = MakeLabel("", Theme.Muted);
        empty.BackColor = Theme.Card;
        empty.TextAlign = ContentAlignment.MiddleCenter;
        notice = MakeLabel("", Theme.Amber);
        rows = new ListBox
        {
            DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = Scale(50), IntegralHeight = false,
            BackColor = Theme.Background, ForeColor = Theme.Primary, BorderStyle = BorderStyle.None,
            AccessibleName = "Tác nhân đang hoạt động"
        };
        rows.DrawItem += DrawRow;
        map = MakeButton("Mở Sơ đồ", openMap);
        map.ForeColor = Theme.Blue;
        power = MakeButton("Bật server", togglePower);
        restart = MakeButton("Khởi động lại", restartServer);
        Controls.AddRange(new Control[] { header, status, mute, summary, empty, rows, notice, map, power, restart });
        ResumeLayout(false);
        Deactivate += delegate
        {
            if (!Visible) return;
            deactivatedAt = clock.ElapsedMilliseconds;
            Hide();
        };
    }

    // Explorer can deactivate the popup just before delivering the tray mouse event.
    internal bool WasVisibleOnTrayClick { get { return Visible || clock.ElapsedMilliseconds - deactivatedAt < 180; } }

    private int Scale(int px) { return (int)Math.Round(px * zoom); }

    private static Label MakeLabel(string text, Color color)
    {
        return new Label { Text = text, ForeColor = color, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
    }

    private static Button MakeButton(string label, Action click)
    {
        var button = new Button
        {
            Text = label, FlatStyle = FlatStyle.Flat, BackColor = Theme.Card, ForeColor = Theme.Primary,
            UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderColor = Theme.Border;
        button.FlatAppearance.MouseOverBackColor = Theme.Border;
        button.Click += delegate { click(); };
        return button;
    }

    internal void Render(ServerReading state, TelemetryReading telemetry, DateTimeOffset clock, bool muted, bool busy)
    {
        now = clock;
        ServerMode mode = state.Mode;
        var snapshot = telemetry.Snapshot;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        status.Text = Theme.Status(mode);
        status.ForeColor = Theme.Tone(mode, false, false);
        mute.Text = muted ? "Bật chuông" : "Tắt chuông";
        summary.Text = snapshot == null ? "— dự án  ·  — tác nhân  ·  — cổng chờ"
            : snapshot.Projects + " dự án  ·  " + count + " tác nhân  ·  " + snapshot.Gates + " cổng chờ";
        empty.Text = mode == ServerMode.Off ? "Bật server để theo dõi tác nhân."
            : mode == ServerMode.Occupied ? "Cổng đang được tiến trình khác sử dụng."
            : mode == ServerMode.Running && snapshot != null ? "Chưa có tác nhân đang chạy."
            : "Chưa nhận được dữ liệu theo dõi.";
        notice.Text = mode == ServerMode.Running && telemetry.IsStale && string.IsNullOrEmpty(state.Notice)
            ? StaleNotice : state.Notice;
        power.Text = mode == ServerMode.Running ? "Tắt server" : "Bật server";
        power.Enabled = !busy && (mode == ServerMode.Off || mode == ServerMode.Running);
        restart.Enabled = !busy && mode == ServerMode.Running;
        map.Enabled = mode == ServerMode.Running;

        if (!ReferenceEquals(displayed, snapshot))
        {
            int top = rows.TopIndex;
            var selected = rows.SelectedItem as AgentRow;
            rows.BeginUpdate();
            try
            {
                rows.Items.Clear();
                if (count > 0)
                {
                    rows.Items.AddRange(snapshot.Agents.ToArray());
                    if (selected != null) rows.SelectedIndex = snapshot.Agents.FindIndex(row => row.Key == selected.Key);
                    rows.TopIndex = Math.Min(top, count - 1);
                }
            }
            finally { rows.EndUpdate(); }
            displayed = snapshot;
        }
        rows.Visible = count > 0;
        empty.Visible = count == 0;
        notice.Visible = notice.Text.Length > 0;
        rows.Invalidate();
    }

    internal void Place(Rectangle work)
    {
        int padding = Scale(14);
        int width = Math.Max(Scale(350), Math.Min(Scale(470), work.Width - padding * 2));
        int content = width - padding * 2;
        int headerHeight = Scale(30);
        int buttonHeight = Scale(34);
        int summaryHeight = Scale(30);
        int offset = padding + headerHeight + summaryHeight;
        int noticeHeight = notice.Text.Length > 0 ? Math.Max(Scale(24), notice.GetPreferredSize(new Size(content, 0)).Height) : 0;
        int fixedHeight = offset + padding * 2 + noticeHeight + buttonHeight;
        int availableRows = Math.Max(1, (work.Height - fixedHeight - padding * 2) / rows.ItemHeight);
        int rowHeight = rows.ItemHeight * Math.Max(1, Math.Min(rows.Items.Count, Math.Min(6, availableRows)));
        int height = fixedHeight + rowHeight;
        int muteWidth = Scale(88);
        int badgeWidth = Scale(148);
        int spacing = Scale(8);
        int buttonWidth = (content - 2 * spacing) / 3;

        SuspendLayout();
        Size = new Size(width, height);
        Location = new Point(work.Right - width - padding, work.Bottom - height - padding);
        header.SetBounds(padding, padding, content - muteWidth - badgeWidth - spacing * 2, headerHeight);
        status.SetBounds(width - padding - muteWidth - spacing - badgeWidth, padding, badgeWidth, headerHeight);
        mute.SetBounds(width - padding - muteWidth, padding, muteWidth, headerHeight);
        summary.SetBounds(padding, padding + headerHeight, content, summaryHeight);
        rows.SetBounds(padding, offset, content, rowHeight);
        empty.SetBounds(padding, offset, content, rowHeight);
        notice.SetBounds(padding, offset + rowHeight, content, noticeHeight);
        int footer = height - padding - buttonHeight;
        map.SetBounds(padding, footer, buttonWidth, buttonHeight);
        power.SetBounds(padding + buttonWidth + spacing, footer, buttonWidth, buttonHeight);
        restart.SetBounds(padding + 2 * (buttonWidth + spacing), footer, buttonWidth, buttonHeight);
        ResumeLayout(false);
    }

    private void DrawRow(object sender, DrawItemEventArgs e)
    {
        if (e.Index < 0 || e.Index >= rows.Items.Count) return;
        var row = (AgentRow)rows.Items[e.Index];
        var bounds = e.Bounds;
        bounds.Height -= Scale(3);
        Color card = (e.State & DrawItemState.Selected) != 0 ? Theme.Border : Theme.Card;
        using (var brush = new SolidBrush(card)) e.Graphics.FillRectangle(brush, bounds);

        int left = bounds.X + Scale(10);
        int y = bounds.Y + Scale(4);
        int h = Scale(20);
        int timerWidth = Scale(80);
        int timerX = bounds.Right - timerWidth - Scale(10);
        var main = new Rectangle(left, y, Math.Max(1, timerX - left), h);
        var focus = new Rectangle(left, y + h, main.Width, h);
        var timer = new Rectangle(timerX, bounds.Y, timerWidth, bounds.Height);
        var flags = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter;
        long seconds = row.Elapsed(now);
        Color accent = Theme.AgentAccent(row.Role);
        TextRenderer.DrawText(e.Graphics, row.Project + " · " + row.Label, boldFont, main, Theme.Primary, flags);
        TextRenderer.DrawText(e.Graphics, row.Focus, bodyFont, focus, Theme.Muted, flags);
        TextRenderer.DrawText(e.Graphics, ElapsedText(seconds), boldFont, timer,
            seconds >= 300 ? Theme.Amber : accent, flags | TextFormatFlags.Right);
        e.DrawFocusRectangle();
    }

    internal static string ElapsedText(long seconds)
    {
        return seconds < 0 ? "—" : string.Format(CultureInfo.InvariantCulture, "{0:00}p {1:00}s", seconds / 60, seconds % 60);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        using (var pen = new Pen(Theme.Border)) e.Graphics.DrawRectangle(pen, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData != Keys.Escape) return base.ProcessCmdKey(ref msg, keyData);
        Hide();
        return true;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref disposed, 1) != 0) return;
        base.Dispose(disposing);
        if (disposing)
        {
            bodyFont.Dispose();
            boldFont.Dispose();
            titleFont.Dispose();
        }
    }
}

internal sealed class MiniHud : Form
{
    internal const int MaxRows = 4;
    private const int ConduitWidth = 44, AgentWidth = 86, RowHeight = 30;
    private const int WmMouseActivate = 0x0021, MaNoActivate = 3;
    private const int ExTopMost = 0x00000008, ExToolWindow = 0x00000080, ExNoActivate = 0x08000000;
    private const double RestOpacity = 0.88, DimmedOpacity = 0.15;
    private const int AutoDimDelayMs = 30000, FadeDurationMs = 280;
    private static readonly Stopwatch IdleClock = Stopwatch.StartNew();
    private const TextFormatFlags LineFlags = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine |
        TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding;

    private readonly Font bodyFont = new Font("Segoe UI", 8.5f);
    private readonly Font boldFont = new Font("Segoe UI", 8.5f, FontStyle.Bold);
    private readonly System.Windows.Forms.Timer flowTimer, dimTimer, fadeTimer;
    private readonly Func<long> monotonicMs;
    private readonly Func<bool> pointerOverHud;
    private readonly float zoom;
    private readonly Action toggle, openMap, showMenu, moved;
    private List<AgentRow> visibleRows = new List<AgentRow>();
    private DateTimeOffset now;
    private string summary = "", empty = "";
    private Color dot = Theme.Slate, summaryTone = Theme.Muted;
    private int overflow, disposed;
    private bool expanded, stale, watchdog, toggleHot, togglePressed, clickStartedOnToggle, pressed, dragging;
    private bool autoDimEnabled = true, dimmed, menuOpen;
    private long idleSince, fadeStarted;
    private double fadeFrom;
    private float flowPhase;
    private Point pressCursor, pressLocation;

    internal bool Expanded
    {
        get { return expanded; }
        set { expanded = value; UpdateFlowTimerState(); }
    }

    internal bool FlowAnimationActive { get { return disposed == 0 && flowTimer.Enabled; } }
    internal bool IsDimmed { get { return dimmed; } }
    internal bool AutoDimTimersActive { get { return dimTimer.Enabled || fadeTimer.Enabled; } }

    internal bool AutoDimEnabled
    {
        get { return autoDimEnabled; }
        set
        {
            if (autoDimEnabled == value) return;
            autoDimEnabled = value;
            Wake();
        }
    }

    internal bool MenuOpen
    {
        get { return menuOpen; }
        set
        {
            if (menuOpen == value) return;
            menuOpen = value;
            Wake();
        }
    }

    // Where the user left the collapsed pill. Expanding re-clamps from here, so collapsing returns to it.
    internal Point? PillAnchor { get; set; }

    internal MiniHud(Action toggle, Action openMap, Action showMenu, Action moved,
        Func<long> monotonicMs = null, Func<bool> pointerOverHud = null)
    {
        this.toggle = toggle;
        this.openMap = openMap;
        this.showMenu = showMenu;
        this.moved = moved;
        this.monotonicMs = monotonicMs ?? delegate { return IdleClock.ElapsedMilliseconds; };
        this.pointerOverHud = pointerOverHud ?? delegate { return ClientRectangle.Contains(PointToClient(Cursor.Position)); };
        using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) zoom = graphics.DpiX / 96f;
        dimTimer = new System.Windows.Forms.Timer { Interval = 250 };
        dimTimer.Tick += delegate { SyncOpacity(); };
        fadeTimer = new System.Windows.Forms.Timer { Interval = 33 };
        fadeTimer.Tick += delegate { AdvanceFade(); };
        flowTimer = new System.Windows.Forms.Timer { Interval = 66 };
        flowTimer.Tick += delegate
        {
            flowPhase = (flowPhase + 0.066f) % 1f;
            Invalidate(new Rectangle(Scale(10) + Scale(AgentWidth), Scale(32) + 1,
                Scale(ConduitWidth), visibleRows.Count * Scale(RowHeight)));
        };
        AutoScaleMode = AutoScaleMode.None;
        Text = "Izu Mini-HUD";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Theme.Background;
        DoubleBuffered = true;
        AllowTransparency = true; // Keeps the layered style stable while hover changes the opacity.
        Opacity = RestOpacity;
        Size = new Size(CollapsedWidth, Scale(32));
    }

    protected override bool ShowWithoutActivation { get { return true; } }
    internal bool ActivationSuppressed { get { return ShowWithoutActivation; } }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= ExNoActivate | ExToolWindow | ExTopMost;
            return parameters;
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmMouseActivate)
        {
            m.Result = (IntPtr)MaNoActivate;
            return;
        }
        base.WndProc(ref m);
    }

    private int Scale(int px) { return (int)Math.Round(px * zoom); }

    internal int CollapsedWidth { get { return Scale(268); } }
    internal int ExpandedWidth { get { return Scale(396); } }
    private Rectangle ToggleBounds { get { return new Rectangle(ClientSize.Width - Scale(26), 0, Scale(26), Scale(32)); } }

    private static bool Overdue(AgentRow row, DateTimeOffset at) { return row.Role != "neon" && row.Elapsed(at) >= 300; }

    private static string ShortLabel(AgentRow row)
    {
        int separator = row.Label.IndexOf(" · ", StringComparison.Ordinal);
        string label = separator < 0 ? row.Label : row.Label.Substring(separator + 3);
        // The timer follows the label, so the label is what gets shortened.
        return label.Length <= 14 ? label : label.Substring(0, 13) + "…";
    }

    internal static string FormatPillSummary(ServerMode mode, TelemetryReading observed, DateTimeOffset at)
    {
        if (mode == ServerMode.Off) return "Đã tắt";
        if (mode == ServerMode.Occupied) return "Cổng 4173 bận";
        if (mode == ServerMode.Starting) return "Đang khởi động…";
        if (mode != ServerMode.Running) return "Chưa rõ trạng thái";

        var snapshot = observed.Snapshot;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        if (observed.IsStale) return count > 0 ? count + " chạy · Cũ >20s" : "Cũ >20s";
        if (snapshot == null) return "Đang chờ dữ liệu…";
        if (count == 0) return "Đang chạy · 0 chạy";

        var lead = snapshot.Agents.Where(row => Overdue(row, at)).OrderByDescending(row => row.Elapsed(at)).FirstOrDefault()
            ?? snapshot.Agents.FirstOrDefault(row => row.Role != "neon") ?? snapshot.Agents[0];
        return count + " chạy · " + ShortLabel(lead) + " " + Popup.ElapsedText(lead.Elapsed(at));
    }

    internal static List<AgentRow> SelectVisibleRows(IList<AgentRow> agents, DateTimeOffset at, int limit)
    {
        // OrderBy is stable: each group keeps its snapshot order.
        return agents.OrderBy(row => Overdue(row, at) ? 0 : 1).Take(limit).ToList();
    }

    internal static Rectangle SnapAndClamp(Rectangle bounds, Rectangle work, int snapMargin, int edgePadding)
    {
        int x = bounds.X, y = bounds.Y;
        if (bounds.Left - work.Left <= snapMargin) x = work.Left + edgePadding;
        else if (work.Right - bounds.Right <= snapMargin) x = work.Right - edgePadding - bounds.Width;
        if (bounds.Top - work.Top <= snapMargin) y = work.Top + edgePadding;
        else if (work.Bottom - bounds.Bottom <= snapMargin) y = work.Bottom - edgePadding - bounds.Height;
        x = Math.Max(work.Left, Math.Min(x, work.Right - bounds.Width));
        y = Math.Max(work.Top, Math.Min(y, work.Bottom - bounds.Height));
        return new Rectangle(x, y, bounds.Width, bounds.Height);
    }

    // Preserve a shared edge for both sizes when the card is dropped against the right or bottom.
    internal static Point AnchorFor(Rectangle dropped, Rectangle work, Size pill, int edgePadding)
    {
        bool right = dropped.Right >= work.Right - edgePadding && dropped.Left > work.Left + edgePadding;
        bool bottom = dropped.Bottom >= work.Bottom - edgePadding && dropped.Top > work.Top + edgePadding;
        return new Point(right ? dropped.Right - pill.Width : dropped.X, bottom ? dropped.Bottom - pill.Height : dropped.Y);
    }

    internal void Render(ServerMode mode, TelemetryReading observed, DateTimeOffset clock, bool overdue)
    {
        now = clock;
        var snapshot = mode == ServerMode.Running ? observed.Snapshot : null;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        stale = mode == ServerMode.Running && observed.IsStale;
        watchdog = overdue;
        summary = FormatPillSummary(mode, observed, now);
        dot = stale ? Theme.Slate : Theme.Tone(mode, count > 0, watchdog);
        summaryTone = watchdog && !stale ? Theme.Amber : Theme.Muted;
        visibleRows = count == 0 ? new List<AgentRow>() : SelectVisibleRows(snapshot.Agents, now, MaxRows);
        overflow = count - visibleRows.Count;
        empty = mode == ServerMode.Off ? "Bật server để theo dõi."
            : mode == ServerMode.Occupied ? "Cổng 4173 đang bận."
            : mode == ServerMode.Starting ? "Đang khởi động…"
            : mode != ServerMode.Running ? "Chưa rõ trạng thái."
            : snapshot == null ? "Đang chờ dữ liệu…" : "Chưa có tác nhân đang chạy.";
        AccessibleName = "Izu · " + summary;
        UpdateFlowTimerState();
        Invalidate();
    }

    private void UpdateFlowTimerState()
    {
        if (flowTimer == null || disposed != 0) return;
        flowTimer.Enabled = Visible && Expanded && !stale && !dimmed && visibleRows.Count > 0;
        if (!flowTimer.Enabled) flowPhase = 0;
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (dimTimer == null || disposed != 0) return;
        if (Visible) Wake();
        else
        {
            dimTimer.Stop();
            fadeTimer.Stop();
            dimmed = false;
            UpdateFlowTimerState();
        }
    }

    private int ContentHeight()
    {
        if (!Expanded) return Scale(32);
        int height = Scale(32) + 1 + Scale(RowHeight) * Math.Max(1, visibleRows.Count) + Scale(4);
        if (overflow > 0) height += Scale(20);
        if (stale) height += Scale(20);
        return height;
    }

    internal Rectangle CurrentWork()
    {
        return PillAnchor.HasValue
            ? Screen.FromRectangle(new Rectangle(PillAnchor.Value, new Size(CollapsedWidth, Scale(32)))).WorkingArea
            : Screen.PrimaryScreen.WorkingArea;
    }

    internal void Place(Rectangle work)
    {
        var size = new Size(Math.Min(Expanded ? ExpandedWidth : CollapsedWidth, work.Width), Math.Min(ContentHeight(), work.Height));
        UpdateFlowTimerState();
        if (dragging)
        {
            Size = size;
            SyncOpacity();
            return;
        }
        int padding = Scale(14);
        Point origin = PillAnchor ?? new Point(work.Right - Math.Min(CollapsedWidth, work.Width) - padding, work.Top + padding);
        Rectangle next = SnapAndClamp(new Rectangle(origin, size), work, Scale(16), padding);
        if (Bounds != next) Bounds = next;
        SyncOpacity();
    }

    private bool HoldingPointer { get { return dragging || pressed || (togglePressed && Capture); } }
    private bool IsInteracting() { return HoldingPointer || pointerOverHud(); }

    internal void Wake() { if (disposed == 0 && Visible) Wake(IsInteracting()); }

    private void Wake(bool interacting)
    {
        if (disposed != 0 || !Visible) return;
        dimmed = false;
        fadeTimer.Stop();
        idleSince = monotonicMs();
        double opacity = interacting ? 1.0 : RestOpacity;
        if (Opacity != opacity) Opacity = opacity;
        dimTimer.Enabled = autoDimEnabled && !menuOpen;
        UpdateFlowTimerState();
    }

    private void SyncOpacity()
    {
        if (disposed != 0 || !Visible) return;
        if (IsInteracting())
        {
            if (dimmed || Opacity != 1.0) Wake(true);
            else idleSince = monotonicMs();
            return;
        }
        if (Opacity == 1.0) Wake(false);
        if (!autoDimEnabled || menuOpen || dimmed) return;
        long current = monotonicMs();
        if (current - idleSince < AutoDimDelayMs) return;
        dimmed = true;
        UpdateFlowTimerState();
        dimTimer.Stop();
        fadeFrom = Opacity;
        fadeStarted = current;
        fadeTimer.Start();
    }

    internal void AdvanceFade()
    {
        if (disposed != 0 || !fadeTimer.Enabled) return;
        if (IsInteracting()) { Wake(true); return; }
        double progress = (monotonicMs() - fadeStarted) / (double)FadeDurationMs;
        if (progress >= 1.0)
        {
            Opacity = DimmedOpacity;
            fadeTimer.Stop();
        }
        else Opacity = fadeFrom + (DimmedOpacity - fadeFrom) * progress;
    }

    private void SetToggleHot(bool hot)
    {
        if (toggleHot == hot) return;
        toggleHot = hot;
        Cursor = hot ? Cursors.Hand : Cursors.Default;
        Invalidate();
    }

    protected override void OnMouseEnter(EventArgs e)
    {
        base.OnMouseEnter(e);
        Wake(true);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        SetToggleHot(false);
        Wake(HoldingPointer);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        Wake(true);
        if (e.Button != MouseButtons.Left) return;
        togglePressed = ToggleBounds.Contains(e.Location);
        // Expanding can slide other content under the pointer between the two clicks of a double-click.
        if (e.Clicks == 1) clickStartedOnToggle = togglePressed;
        pressed = !togglePressed;
        pressCursor = Cursor.Position;
        pressLocation = Location;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (!pressed)
        {
            SetToggleHot(ToggleBounds.Contains(e.Location));
            return;
        }
        Point cursor = Cursor.Position;
        int dx = cursor.X - pressCursor.X, dy = cursor.Y - pressCursor.Y;
        Size threshold = SystemInformation.DragSize;
        if (!dragging && Math.Abs(dx) <= threshold.Width / 2 && Math.Abs(dy) <= threshold.Height / 2) return;
        dragging = true;
        Location = new Point(pressLocation.X + dx, pressLocation.Y + dy);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Right)
        {
            Wake();
            showMenu();
            return;
        }
        if (e.Button != MouseButtons.Left) { Wake(); return; }
        bool clickedToggle = togglePressed && ToggleBounds.Contains(e.Location);
        togglePressed = false;
        FinishDrag();
        if (clickedToggle) toggle();
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        base.OnMouseCaptureChanged(e);
        if (!Capture && (pressed || dragging)) FinishDrag();
    }

    private void FinishDrag()
    {
        pressed = false;
        if (!dragging) { Wake(); return; }
        dragging = false;
        Rectangle work = Screen.FromPoint(Cursor.Position).WorkingArea;
        Bounds = SnapAndClamp(Bounds, work, Scale(16), Scale(14));
        PillAnchor = AnchorFor(Bounds, work, new Size(CollapsedWidth, Scale(32)), Scale(14));
        Wake();
        moved();
    }

    protected override void OnMouseDoubleClick(MouseEventArgs e)
    {
        base.OnMouseDoubleClick(e);
        if (e.Button == MouseButtons.Left && !clickStartedOnToggle && !ToggleBounds.Contains(e.Location)) openMap();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var graphics = e.Graphics;
        int width = ClientSize.Width, header = Scale(32);
        Rectangle button = ToggleBounds;
        if (toggleHot)
            using (var brush = new SolidBrush(Theme.Border)) graphics.FillRectangle(brush, button);
        FillDot(graphics, dot, Scale(10), header / 2, Scale(8));

        int left = Scale(24);
        int brand = TextRenderer.MeasureText(graphics, "IZU", boldFont, Size.Empty,
            TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding).Width;
        TextRenderer.DrawText(graphics, "IZU", boldFont, new Rectangle(left, 0, brand, header), Theme.Primary, LineFlags);
        left += brand + Scale(8);
        if (!Expanded && !stale)
        {
            foreach (AgentRow row in visibleRows)
            {
                FillDot(graphics, Theme.AgentAccent(row.Role), left, header / 2, Scale(5));
                left += Scale(9);
            }
            if (visibleRows.Count > 0) left += Scale(4);
        }
        TextRenderer.DrawText(graphics, summary, bodyFont, new Rectangle(left, 0, Math.Max(1, button.Left - left - Scale(4)), header),
            summaryTone, LineFlags);
        TextRenderer.DrawText(graphics, Expanded ? "▴" : "▾", boldFont, button, toggleHot ? Theme.Primary : Theme.Muted,
            LineFlags | TextFormatFlags.HorizontalCenter);

        if (Expanded) PaintCard(graphics, e.ClipRectangle, width, header);
        using (var pen = new Pen(watchdog ? Theme.Amber : Theme.Border))
            graphics.DrawRectangle(pen, 0, 0, width - 1, ClientSize.Height - 1);
    }

    private void PaintCard(Graphics graphics, Rectangle clip, int width, int header)
    {
        using (var pen = new Pen(Theme.Border)) graphics.DrawLine(pen, 0, header, width, header);
        int y = header + 1, inset = Scale(10), rowHeight = Scale(RowHeight), pillHeight = Scale(22);
        foreach (AgentRow row in visibleRows)
        {
            Color accent = Theme.AgentAccent(row.Role);
            int top = y + (rowHeight - pillHeight) / 2, center = y + rowHeight / 2;
            var agent = new Rectangle(inset, top, Scale(AgentWidth), pillHeight);
            var conduit = new Rectangle(agent.Right, y, Scale(ConduitWidth), rowHeight);
            var project = new Rectangle(conduit.Right, top, width - inset - conduit.Right, pillHeight);
            if (clip.IntersectsWith(agent))
            {
                PaintPill(graphics, agent, Color.FromArgb(105, accent));
                FillDot(graphics, accent, agent.Left + Scale(7), center, Scale(6));
                int labelX = agent.Left + Scale(18);
                TextRenderer.DrawText(graphics, ShortLabel(row), bodyFont,
                    new Rectangle(labelX, top, agent.Right - labelX - Scale(6), pillHeight), Theme.Primary, LineFlags);
            }
            if (clip.IntersectsWith(conduit)) PaintConduit(graphics, conduit, accent, center);
            if (project.Width > Scale(20) && clip.IntersectsWith(project))
            {
                PaintPill(graphics, project, Theme.Border);
                int textPadding = Scale(8), timerWidth = Math.Min(Scale(76), project.Width - 2 * textPadding);
                var timer = new Rectangle(project.Right - textPadding - timerWidth, top, timerWidth, pillHeight);
                int labelX = project.Left + textPadding;
                var label = new Rectangle(labelX, top, Math.Max(0, timer.Left - labelX - Scale(6)), pillHeight);
                if (label.Width > 0)
                    TextRenderer.DrawText(graphics, FitProjectLabel(graphics, row.Project, label.Width), bodyFont,
                        label, Theme.Primary, LineFlags);
                long seconds = row.Elapsed(now);
                TextRenderer.DrawText(graphics, Popup.ElapsedText(seconds), boldFont, timer,
                    seconds >= 300 ? Theme.Amber : accent, LineFlags | TextFormatFlags.Right);
            }
            y += rowHeight;
        }
        int lineWidth = Math.Max(1, width - 2 * inset);
        if (visibleRows.Count == 0)
        {
            TextRenderer.DrawText(graphics, empty, bodyFont, new Rectangle(inset, y, lineWidth, rowHeight), Theme.Muted, LineFlags);
            y += rowHeight;
        }
        if (overflow > 0)
        {
            TextRenderer.DrawText(graphics, "+" + overflow + " luồng khác · Bấm đúp mở Sơ đồ luồng", bodyFont,
                new Rectangle(inset, y, lineWidth, Scale(20)), Theme.Muted, LineFlags);
            y += Scale(20);
        }
        if (stale)
            TextRenderer.DrawText(graphics, "Dữ liệu cũ (>20s) — đang kết nối lại…", bodyFont,
                new Rectangle(inset, y, lineWidth, Scale(20)), Theme.Amber, LineFlags);
    }

    private string FitProjectLabel(Graphics graphics, string label, int width)
    {
        if (TextRenderer.MeasureText(graphics, label, bodyFont, Size.Empty, LineFlags).Width <= width) return label;
        foreach (int start in StringInfo.ParseCombiningCharacters(label))
        {
            if (start == 0) continue;
            string suffix = "…" + label.Substring(start);
            if (TextRenderer.MeasureText(graphics, suffix, bodyFont, Size.Empty, LineFlags).Width <= width) return suffix;
        }
        return "…";
    }

    private void PaintPill(Graphics graphics, Rectangle bounds, Color border)
    {
        var previous = graphics.SmoothingMode;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        int diameter = Scale(10);
        using (var shape = new GraphicsPath())
        using (var fill = new SolidBrush(Theme.Card))
        using (var pen = new Pen(border, Scale(1)))
        {
            shape.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
            shape.AddArc(bounds.Right - diameter - 1, bounds.Top, diameter, diameter, 270, 90);
            shape.AddArc(bounds.Right - diameter - 1, bounds.Bottom - diameter - 1, diameter, diameter, 0, 90);
            shape.AddArc(bounds.Left, bounds.Bottom - diameter - 1, diameter, diameter, 90, 90);
            shape.CloseFigure();
            graphics.FillPath(fill, shape);
            graphics.DrawPath(pen, shape);
        }
        graphics.SmoothingMode = previous;
    }

    private void PaintConduit(Graphics graphics, Rectangle conduit, Color accent, int center)
    {
        var previous = graphics.SmoothingMode;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        int start = conduit.Left + Scale(6), tip = conduit.Right - Scale(5), wing = Scale(4);
        using (var pen = new Pen(accent, 1.5f * zoom))
        {
            graphics.DrawLine(pen, start, center, tip, center);
            graphics.DrawLine(pen, tip - wing, center - wing, tip, center);
            graphics.DrawLine(pen, tip - wing, center + wing, tip, center);
        }
        if (!stale)
        {
            int x = start + (int)Math.Round(flowPhase * (tip - wing - start));
            int glow = Scale(9), core = Scale(5);
            FillDot(graphics, Color.FromArgb(100, accent), x - glow / 2, center, glow);
            FillDot(graphics, Theme.Primary, x - core / 2, center, core);
        }
        graphics.SmoothingMode = previous;
    }

    private static void FillDot(Graphics graphics, Color color, int x, int centerY, int size)
    {
        var previous = graphics.SmoothingMode;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (var brush = new SolidBrush(color)) graphics.FillEllipse(brush, x, centerY - size / 2, size, size);
        graphics.SmoothingMode = previous;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref disposed, 1) != 0) return;
        if (disposing)
        {
            dimTimer.Dispose();
            fadeTimer.Dispose();
            flowTimer.Dispose();
        }
        base.Dispose(disposing);
        if (disposing)
        {
            bodyFont.Dispose();
            boldFont.Dispose();
        }
    }
}

internal sealed class TrayMenuColors : ProfessionalColorTable
{
    public override Color ToolStripDropDownBackground { get { return Theme.Card; } }
    public override Color MenuBorder { get { return Theme.Border; } }
    public override Color MenuItemBorder { get { return Theme.Border; } }
    public override Color MenuItemSelected { get { return Theme.Border; } }
    public override Color ImageMarginGradientBegin { get { return Theme.Card; } }
    public override Color ImageMarginGradientMiddle { get { return Theme.Card; } }
    public override Color ImageMarginGradientEnd { get { return Theme.Card; } }
    public override Color CheckBackground { get { return Theme.Blue; } }
    public override Color CheckSelectedBackground { get { return Theme.Blue; } }
    public override Color SeparatorDark { get { return Theme.Border; } }
    public override Color SeparatorLight { get { return Theme.Card; } }
}

internal sealed class TrayApp : ApplicationContext
{
    private const string Map = "/?view=map&theme=dark";
    private const string Board = "/?view=board&theme=dark";
    private readonly string statePath;
    private readonly NotifyIcon tray;
    private readonly ContextMenuStrip menu;
    private readonly Popup popup;
    private readonly ToolStripMenuItem pin, autoDim, power, restart, mute, stopExit;
    private readonly MiniHud hud;
    private readonly bool interactive;
    private static readonly Keys[] HudMenuMouseButtons = { Keys.LButton, Keys.RButton, Keys.MButton };
    private readonly System.Windows.Forms.Timer tick, singleClick, menuWatch;
    private IntPtr menuForeground;
    private readonly EventWaitHandle showSignal;
    private readonly Telemetry telemetry;
    private readonly ServerMonitor monitor;
    private readonly AlertLedger alerts = new AlertLedger();
    private TrayIconImage icon;
    private Color iconTone;
    private TrayPreferences preferences;
    private bool popupBeforeClick;
    private string popupNotice = "";
    private Rectangle work;
    private int disposed;

    internal TrayApp(string repo, EventWaitHandle showSignal, bool showIcon = true, Func<Listener> inspect = null)
    {
        this.showSignal = showSignal;
        statePath = Path.Combine(repo, @"runs\phase3a-lab\izu-tray-state.json");
        preferences = TrayState.ReadPreferences(statePath);
        interactive = showIcon;
        popup = new Popup(ToggleMute, delegate { Open(Map); }, TogglePower, delegate { Request(ServerAction.Restart); });
        hud = new MiniHud(ToggleHudExpanded, delegate { Open(Map); }, ShowHudMenu, SaveHudPosition);
        // Catch up on changes that arrived before the HUD had a handle to post to.
        hud.HandleCreated += delegate { OnTelemetryChanged(); };
        hud.Expanded = preferences.HudExpanded;
        hud.AutoDimEnabled = preferences.HudAutoDim;
        if (preferences.HudX.HasValue && preferences.HudY.HasValue)
            hud.PillAnchor = new Point(preferences.HudX.Value, preferences.HudY.Value);
        menu = new ContextMenuStrip { Renderer = new ToolStripProfessionalRenderer(new TrayMenuColors()) };
        menuWatch = new System.Windows.Forms.Timer { Interval = 30 };
        menuWatch.Tick += delegate { DismissHudMenu(); };
        menu.Closed += delegate { menuWatch.Stop(); hud.MenuOpen = false; };
        AddItem("Mở bảng nhanh", TogglePopup);
        pin = AddItem("Ghim Mini-HUD", ToggleHudPinned);
        autoDim = AddItem("Tự làm mờ sau 30 giây", ToggleHudAutoDim);
        AddItem("Mở Sơ đồ luồng (Dark)", delegate { Open(Map); });
        AddItem("Mở Bảng công việc", delegate { Open(Board); });
        menu.Items.Add(new ToolStripSeparator());
        power = AddItem("Bật máy chủ :4173", TogglePower);
        restart = AddItem("Khởi động lại máy chủ", delegate { Request(ServerAction.Restart); });
        menu.Items.Add(new ToolStripSeparator());
        mute = AddItem("Tắt cảnh báo (Mute)", ToggleMute);
        AddItem("Thoát khay (giữ máy chủ)", ExitThread);
        stopExit = AddItem("Tắt máy chủ & Thoát", delegate { Request(ServerAction.StopAndExit); });
        menu.Opening += delegate { UpdateMenu(); };

        tray = new NotifyIcon { ContextMenuStrip = menu };
        singleClick = new System.Windows.Forms.Timer { Interval = SystemInformation.DoubleClickTime + 40 };
        singleClick.Tick += delegate
        {
            singleClick.Stop();
            if (popupBeforeClick) popup.Hide(); else ShowPopup();
        };
        tray.MouseDown += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && !singleClick.Enabled) popupBeforeClick = popup.WasVisibleOnTrayClick;
        };
        tray.MouseClick += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && e.Clicks == 1) singleClick.Start();
        };
        tray.MouseDoubleClick += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            singleClick.Stop();
            Open(Map);
        };
        tray.BalloonTipClicked += delegate { Open(Map); };

        telemetry = new Telemetry(updated: interactive ? (Action)OnTelemetryChanged : null);
        monitor = new ServerMonitor(repo, telemetry, inspect);
        tick = new System.Windows.Forms.Timer { Interval = 1000 };
        tick.Tick += delegate { Update(); };
        tray.Visible = showIcon;
        Update();
        tick.Start();
    }

    private ToolStripMenuItem AddItem(string text, Action click)
    {
        var item = new ToolStripMenuItem(text) { ForeColor = Theme.Primary };
        item.Click += delegate { click(); };
        menu.Items.Add(item);
        return item;
    }

    internal void ShowPopup()
    {
        if (!interactive) return;
        work = Screen.FromPoint(Cursor.Position).WorkingArea;
        RenderPopup();
        popup.Show();
        popup.Activate();
    }

    private void TogglePopup()
    {
        if (popup.Visible) popup.Hide(); else ShowPopup();
    }

    private void UpdateMenu()
    {
        var mode = monitor.Reading.Mode;
        bool running = mode == ServerMode.Running;
        power.Text = running ? "Tắt máy chủ :4173" : "Bật máy chủ :4173";
        power.Enabled = !monitor.Busy && (running || mode == ServerMode.Off);
        stopExit.Enabled = restart.Enabled = !monitor.Busy && running;
        mute.Checked = preferences.Muted;
        pin.Checked = preferences.HudPinned;
        autoDim.Checked = preferences.HudAutoDim;
    }

    internal bool PopupVisible { get { return popup.Visible; } }
    internal bool HudVisible { get { return hud.Visible; } }

    private void OnTelemetryChanged()
    {
        if (!interactive || Volatile.Read(ref disposed) != 0 || hud.IsDisposed || !hud.IsHandleCreated) return;
        try
        {
            hud.BeginInvoke((Action)delegate
            {
                if (disposed == 0) SyncHud();
            });
        }
        catch (InvalidOperationException) { } // Includes ObjectDisposedException if teardown races BeginInvoke.
    }

    private void SyncHud()
    {
        // Headless runs (self-test teardown) must never put a window on screen.
        if (!interactive || !preferences.HudPinned)
        {
            hud.Hide();
            return;
        }
        var reading = monitor.Reading;
        var observed = reading.Mode == ServerMode.Running ? telemetry.Reading : default(TelemetryReading);
        hud.Render(reading.Mode, observed, DateTimeOffset.UtcNow, alerts.HasWatchdog && observed.Snapshot != null);
        hud.Place(hud.CurrentWork());
        if (!hud.Visible) hud.Show();
    }

    private void ToggleHudPinned()
    {
        var next = preferences.Copy();
        next.HudPinned = !next.HudPinned;
        SaveHud(next);
    }

    private void ToggleHudExpanded()
    {
        var next = preferences.Copy();
        next.HudExpanded = !next.HudExpanded;
        hud.Expanded = next.HudExpanded;
        hud.Wake();
        SaveHud(next);
    }

    private void ToggleHudAutoDim()
    {
        var next = preferences.Copy();
        next.HudAutoDim = !next.HudAutoDim;
        SaveHud(next);
    }

    private void SaveHudPosition()
    {
        var next = preferences.Copy();
        next.HudX = hud.PillAnchor.Value.X;
        next.HudY = hud.PillAnchor.Value.Y;
        SaveHud(next);
    }

    private void SaveHud(TrayPreferences next)
    {
        // The HUD follows the user's action even when it cannot be persisted.
        preferences = next;
        hud.AutoDimEnabled = next.HudAutoDim;
        try
        {
            TrayState.Write(statePath, next);
            popupNotice = "";
        }
        catch (IOException) { popupNotice = "Không lưu được cài đặt Mini-HUD."; }
        catch (UnauthorizedAccessException) { popupNotice = "Không lưu được cài đặt Mini-HUD."; }
        SyncHud();
        if (popup.Visible) RenderPopup();
        UpdateMenu();
    }

    private void ShowHudMenu()
    {
        hud.Wake();
        menuForeground = Native.GetForegroundWindow();
        menu.Show(Cursor.Position);
        if (!menu.Visible) return;
        hud.MenuOpen = true;
        FlushHudMenuInput(Native.GetAsyncKeyState);
        menuWatch.Start();
    }

    internal static void FlushHudMenuInput(Func<int, short> keyState)
    {
        foreach (Keys button in HudMenuMouseButtons) keyState((int)button);
        keyState((int)Keys.Escape);
    }

    // The HUD never activates this app, so WinForms may not see outside clicks and would leave the menu open.
    private void DismissHudMenu()
    {
        if (!menu.Visible)
        {
            menuWatch.Stop();
            return;
        }
        if (HudMenuInputDismisses(Native.GetAsyncKeyState, !menu.Bounds.Contains(Cursor.Position)) ||
            Native.GetForegroundWindow() != menuForeground)
        {
            menu.Close();
        }
    }

    internal static bool HudMenuInputDismisses(Func<int, short> keyState, bool cursorOutside)
    {
        // Consume clicks while inside the menu too, so they cannot dismiss it on a later tick.
        bool mousePressed = false;
        foreach (Keys button in HudMenuMouseButtons) mousePressed |= (keyState((int)button) & 0x8001) != 0;
        return (keyState((int)Keys.Escape) & 0x8001) != 0 || (cursorOutside && mousePressed);
    }

    private void Update()
    {
        if (monitor.ExitRequested) { ExitThread(); return; }
        var reading = monitor.Reading;
        var observed = reading.Mode == ServerMode.Running ? telemetry.Reading : default(TelemetryReading);
        var snapshot = observed.Snapshot;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        var messages = alerts.Update(snapshot, reading.Mode, reading.UnexpectedStops, DateTimeOffset.UtcNow,
            preferences.Muted, observed.IsStale);
        if (alerts.FreshWatchdog) hud.Wake();
        bool watchdog = alerts.HasWatchdog && snapshot != null;
        Color tone = Theme.Tone(reading.Mode, count > 0, watchdog);
        if (icon == null || iconTone != tone)
        {
            int size = SystemInformation.SmallIconSize.Width > 16 ? 32 : 16;
            var next = new TrayIconImage(tone, size);
            try { tray.Icon = next.Icon; }
            catch { next.Dispose(); throw; }
            if (icon != null) icon.Dispose();
            icon = next;
            iconTone = tone;
        }
        string tooltip = Theme.Tooltip(reading.Mode, count, watchdog);
        if (tray.Text != tooltip) tray.Text = tooltip;
        if (messages.Count > 0 && tray.Visible)
            tray.ShowBalloonTip(4500, "Izu Office", string.Join(Environment.NewLine, messages), ToolTipIcon.Warning);

        SyncHud();
        if (showSignal.WaitOne(0)) ShowPopup();
        else if (popup.Visible) RenderPopup();
    }

    private void RenderPopup()
    {
        var reading = monitor.Reading;
        var observed = reading.Mode == ServerMode.Running ? telemetry.Reading : default(TelemetryReading);
        var display = popupNotice.Length == 0 ? reading : new ServerReading(reading.Mode, reading.UnexpectedStops, popupNotice);
        popup.Render(display, observed, DateTimeOffset.UtcNow, preferences.Muted, monitor.Busy);
        popup.Place(work);
    }

    internal void Request(ServerAction action)
    {
        popupNotice = "";
        monitor.Request(action);
        if (popup.Visible) RenderPopup();
    }

    private void TogglePower()
    {
        var mode = monitor.Reading.Mode;
        if (mode == ServerMode.Running) Request(ServerAction.Stop);
        else if (mode == ServerMode.Off) Request(ServerAction.Start);
    }

    private void ToggleMute()
    {
        try
        {
            var next = preferences.Copy();
            next.Muted = !next.Muted;
            TrayState.Write(statePath, next);
            preferences = next;
            popupNotice = "";
        }
        catch (IOException) { popupNotice = "Không lưu được cài đặt chuông."; }
        catch (UnauthorizedAccessException) { popupNotice = "Không lưu được cài đặt chuông."; }
        if (popup.Visible) RenderPopup();
        UpdateMenu();
    }

    private void Open(string page)
    {
        OpenWhenRunning(monitor.Inspect().Mode, delegate { OpenBrowser(page); }, ShowPopup);
    }

    internal static void OpenWhenRunning(ServerMode mode, Action openBrowser, Action showPopup)
    {
        if (mode == ServerMode.Running) openBrowser();
        else showPopup();
    }

    private void OpenBrowser(string page)
    {
        popup.Hide();
        try
        {
            using (Process.Start(new ProcessStartInfo(Telemetry.BaseUrl + page) { UseShellExecute = true })) { }
        }
        catch (System.ComponentModel.Win32Exception)
        {
            popupNotice = "Không mở được trình duyệt.";
            ShowPopup();
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref disposed, 1) != 0) return;
        if (disposing)
        {
            tick.Dispose();
            singleClick.Dispose();
            tray.Visible = false;
            tray.Icon = null;
            tray.Dispose();
            if (icon != null) icon.Dispose();
            hud.Dispose();
            menu.Dispose();
            menuWatch.Dispose();
            popup.Dispose();
            monitor.Dispose();
            telemetry.Dispose();
        }
        base.Dispose(disposing);
    }
}

internal static class SelfTest
{
    internal static int Run()
    {
        if (!Console.IsOutputRedirected) Native.AttachConsole(uint.MaxValue);
        var serializer = Json.Serializer();
        var passed = new List<string>();
        try
        {
            var now = new DateTimeOffset(2026, 12, 3, 8, 5, 0, TimeSpan.Zero);
            const string payload = @"{
              ""observedAt"":""2026-12-03T08:05:00Z"",
              ""catalog"":[{""id"":""lab"",""name"":""Lab thử"",""brain"":""Ignore"",""root"":""C:\\private""}],
              ""projects"":{
                ""izu"":{""sharedBrain"":{""status"":""open"",""gates"":[""One"",""Two""]},""roles"":{
                  ""neon"":{""active"":true,""startedAt"":""2026-12-03T07:45:00Z"",""focus"":""Đang điều phối""},
                  ""claude"":{""active"":true,""model"":""claude-sonnet-5-5"",""startedAt"":""2026-12-03T08:01:00Z""},
                  ""codex"":{""active"":false,""workers"":1,""startedAt"":""2026-12-03T08:01:00Z"",""activity"":""Đang kiểm chứng""}
                }, ""delegations"":[
                  {""id"":""same"",""target"":""sol"",""state"":""running"",""startedAt"":""2026-12-03T08:01:00Z""},
                  {""id"":""running"",""target"":""secret"",""state"":""running"",""startedAt"":""2026-12-03T08:00:00Z"",""label"":""C:\\private\\token""},
                  {""id"":""done"",""target"":""sol"",""state"":""ended"",""startedAt"":""2026-12-03T07:50:00Z""}
                ]},
                ""lab"":{""sharedBrain"":{""gates"":null},""roles"":{
                  ""claude"":{""active"":true,""model"":""claude-opus-5-5"",""startedAt"":""2026-12-03T08:02:00Z""},
                  ""extras"":[
                    {""id"":""luna"",""name"":""Codex · Luna"",""active"":true,""startedAt"":""2026-12-03T08:00:00Z"",""focus"":""Đang sửa mã""},
                    {""id"":""unsafe"",""name"":""sk-fake-secret"",""active"":true,""focus"":""C:\\private""}
                  ]
                }}
              }
            }";
            var snapshot = Snapshot.Parse(payload, serializer);
            Check(snapshot.Projects == 2 && snapshot.Gates == 2 && snapshot.Agents.Count == 7, "snapshot totals");
            Check(snapshot.Agents.Any(row => row.Label == "Antigravity · Neon" && row.Focus == "Đang điều phối"), "Neon focus");
            Check(snapshot.Agents.Any(row => row.Label == "Claude · Sonnet" && row.Project == "Izu Office"), "Sonnet role");
            Check(snapshot.Agents.Any(row => row.Label == "Claude · Opus" && row.Project == "Lab thử"), "Opus catalog");
            Check(snapshot.Agents.Count(row => row.Label == "Codex · Sol" && row.Focus == "Đang kiểm chứng") == 1, "Codex worker folding");
            Check(snapshot.Agents.Any(row => row.Label == "Codex · Luna" && row.Focus == "Đang sửa mã"), "extra role");
            Check(snapshot.Agents.Any(row => row.Label == "Tác nhân ngoài" && row.Focus == "Đang xử lý" && row.Elapsed(now) == -1)
                && snapshot.Agents.Any(row => row.Role == "delegation" && row.Label == "Tác nhân được giao"), "redacted metadata");
            passed.Add("snapshot");

            CheckCanonicalLanes(serializer);
            passed.Add("lanes");

            var ledger = new AlertLedger();
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now.AddSeconds(-1), false).Count == 0, "watchdog before threshold");
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Single().Contains("2 tác nhân"), "watchdog at threshold");
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 0, "watchdog deduplication");
            ledger.Update(null, ServerMode.Running, 0, now, false);
            ledger.Update(null, ServerMode.Off, 0, now, false);
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 0, "watchdog after telemetry loss");
            ledger.Update(Snapshot.Parse("{\"projects\":{}}", serializer), ServerMode.Running, 0, now, false);
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 1, "watchdog rearmed");
            CheckUnverifiedWatchdog(now, serializer);
            var privateProject = Snapshot.Parse(@"{""catalog"":[{""id"":""fixture"",""name"":""Private Project""}],
                ""projects"":{""fixture"":{""roles"":{""codex"":{""active"":true,""startedAt"":""2026-12-03T08:00:00Z""}}}}}", serializer);
            Check(privateProject.Agents.Single().Project == "Private Project" &&
                new AlertLedger().Update(privateProject, ServerMode.Running, 0, now, false).Single() ==
                    "Có tác nhân chạy quá 5 phút. Bấm để mở Izu Office.", "fixed OS notification text");
            Check(new AlertLedger().Update(snapshot, ServerMode.Occupied, 1, now, true).Count == 0, "mute");
            var mutedLedger = new AlertLedger();
            var mutedSnapshot = Snapshot.Parse("{\"projects\":{}}", serializer);
            mutedSnapshot.Agents.Add(new AgentRow("first", "Fixture", "Sol", "Đang xử lý", "codex", now.AddSeconds(-300)));
            Check(mutedLedger.Update(mutedSnapshot, ServerMode.Running, 0, now.AddSeconds(-1), true).Count == 0 &&
                !mutedLedger.FreshWatchdog, "muted watchdog before threshold");
            Check(mutedLedger.Update(mutedSnapshot, ServerMode.Running, 0, now, true).Count == 0 &&
                mutedLedger.FreshWatchdog, "muted watchdog wakes HUD at threshold");
            Check(mutedLedger.Update(mutedSnapshot, ServerMode.Running, 0, now, true).Count == 0 &&
                !mutedLedger.FreshWatchdog, "muted watchdog wakes HUD once per lane");
            mutedSnapshot.Agents.Add(new AgentRow("second", "Fixture", "Sonnet", "Đang xử lý", "claude", now.AddSeconds(-300)));
            Check(mutedLedger.Update(mutedSnapshot, ServerMode.Running, 0, now, true, stale: true).Count == 0 &&
                !mutedLedger.FreshWatchdog, "stale telemetry cannot wake HUD");
            Check(mutedLedger.Update(mutedSnapshot, ServerMode.Running, 0, now, true).Count == 0 &&
                mutedLedger.FreshWatchdog, "another muted watchdog wakes HUD");
            mutedLedger.Update(null, ServerMode.Running, 0, now, true);
            Check(!mutedLedger.FreshWatchdog, "missing telemetry resets the fresh watchdog signal");
            var conflicts = new AlertLedger();
            Check(conflicts.Update(null, ServerMode.Occupied, 0, now, false).Count == 1, "occupied alert");
            Check(conflicts.Update(null, ServerMode.Occupied, 0, now, false).Count == 0, "occupied deduplication");
            Check(conflicts.Update(null, ServerMode.Off, 1, now, false).Count == 1, "unexpected stop");
            Check(conflicts.Update(null, ServerMode.Off, 1, now, false).Count == 0, "stop deduplication");
            passed.Add("alerts");

            Check(Popup.ElapsedText(300) == "05p 00s" && Popup.ElapsedText(-1) == "—", "elapsed text");
            foreach (ServerMode mode in Enum.GetValues(typeof(ServerMode)))
                Check(Theme.Tooltip(mode, int.MaxValue, true).Length <= 63, "tooltip length");
            passed.Add("tooltip");

            foreach (Color tone in new[] { Theme.Slate, Theme.Green, Theme.Blue, Theme.Amber, Theme.Red })
                foreach (int size in new[] { 16, 32 })
                    using (var image = new TrayIconImage(tone, size))
                        Check(image.Icon.Width == size && image.Icon.Height == size, "icon dimensions");
            passed.Add("icons");

            string state = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "izu-tray-test-" + Guid.NewGuid().ToString("N") + ".json");
            try
            {
                Check(!TrayState.Read(state), "missing state");
                TrayState.Write(state, true);
                Check(TrayState.Read(state), "mute saved");
                TrayState.Write(state, false);
                Check(!TrayState.Read(state) && !File.Exists(state + ".tmp"), "unmute saved");
                File.WriteAllText(state, "{");
                Check(!TrayState.Read(state), "invalid state");
            }
            finally { File.Delete(state); }
            passed.Add("state");

            const string expectedVite = @"C:\Lab Space\runs\phase3a-lab\app\node_modules\vite\bin\vite.js";
            const string command = @"""C:\Program Files\nodejs\node.exe"" ""C:\Lab Space\runs\phase3a-lab\app\node_modules\.bin\..\vite\bin\vite.js"" --host 127.0.0.1 --port 4173 --strictPort";
            Check(Listener.IsViteCommand("node.exe", command, expectedVite), "owned Vite command");
            Check(!Listener.IsViteCommand("other.exe", command, expectedVite)
                && !Listener.IsViteCommand("node.exe", command.Replace("4173", "41730"), expectedVite)
                && !Listener.IsViteCommand("node.exe", command.Replace("Lab Space", "Other Lab"), expectedVite)
                && !Listener.IsViteCommand("node.exe", command + " --port 9000", expectedVite)
                && !Listener.IsViteCommand("node.exe", @"node.exe C:\other.js " + command.Substring(command.IndexOf(" \"C:\\Lab")), expectedVite),
                "foreign commands");
            Check(Listener.IsFullyQualifiedWindowsPath(expectedVite) && Listener.IsFullyQualifiedWindowsPath("G:/lab/vite.js") &&
                Listener.IsFullyQualifiedWindowsPath(@"\\server\share") && !Listener.IsFullyQualifiedWindowsPath(@"\\server") &&
                !Listener.IsFullyQualifiedWindowsPath(@"\\?\G:\lab\vite.js"), "fully qualified Windows paths");
            foreach (string relativeVite in new[] {
                @"\AI-Workstation\Izu Office\runs\phase3a-lab\app\node_modules\vite\bin\vite.js",
                @"G:runs\phase3a-lab\app\node_modules\vite\bin\vite.js" })
            {
                Check(!Listener.IsViteCommand("node.exe", "node.exe \"" + relativeVite + "\" --port 4173",
                    Path.GetFullPath(relativeVite)), "reject drive-relative Vite path");
            }
            passed.Add("server-identity");

            CheckTransport();
            passed.Add("transport");

            CheckStaleTelemetry(now);
            passed.Add("stale-20s");

            CheckFixture(passed);
            CheckBrowserGuard();
            passed.Add("browser-guard");

            CheckTrayPalette();
            passed.Add("tray-palette");

            CheckMiniHud(now, serializer);
            passed.Add("mini-hud");

            Console.WriteLine(serializer.Serialize(new { result = "PASS", checks = passed }));
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine(serializer.Serialize(new { result = "FAIL", checks = passed, error = ex.Message }));
            return 1;
        }
    }

    private static void Check(bool success, string check)
    {
        if (!success) throw new InvalidOperationException(check);
    }

    private static Dictionary<string, object> LaneFixture(string id, string name, string kind = "external",
        string provider = "external", string status = "running")
    {
        string role;
        switch (kind)
        {
            case "core": role = id == "neon" ? "Điều phối" : id == "claude" ? "Lead Coder" : "Backend & Audit"; break;
            case "parallel": role = "Luồng song song"; break;
            case "model": role = "Model động"; break;
            case "ide": role = "IDE Agent"; break;
            default: role = "Tác nhân ngoài"; break;
        }
        return new Dictionary<string, object>
        {
            { "id", id }, { "name", name }, { "kind", kind }, { "provider", provider },
            { "role", role }, { "short", "Agent" }, { "status", status }, { "active", status == "running" }
        };
    }

    private static void CheckCanonicalLanes(JavaScriptSerializer serializer)
    {
        const string start = "2026-12-03T08:00:00Z";
        var cursor = LaneFixture("cursor", "Cursor · Agent", "ide", "cursor");
        cursor["short"] = "Cursor";
        cursor["startedAt"] = start;
        var blockedCursor = new Dictionary<string, object>(cursor);
        blockedCursor["status"] = "unknown";
        blockedCursor["active"] = false;
        blockedCursor["partial"] = true;
        var cursorSnapshot = Snapshot.Parse(serializer.Serialize(new { projects = new {
            izu = new { lanes = new[] { cursor } }, hoc = new { lanes = new[] { blockedCursor } }
        } }), serializer);
        Check(cursorSnapshot.Agents.Count == 1 && cursorSnapshot.Agents[0].Role == "cursor" &&
            cursorSnapshot.Agents[0].Label == "Cursor · Agent" && cursorSnapshot.Agents[0].Started == DateTimeOffset.Parse(start) &&
            cursorSnapshot.PartialLanes == 1, "canonical Cursor running lane and partial health");
        var agyModel = LaneFixture("model-gemini-4-hydrogen-xhigh", "Hydrogen 4 (XHigh)", "model", "antigravity");
        agyModel["short"] = "Hydrogen";
        agyModel["startedAt"] = start;
        var spoofedModel = LaneFixture("model-gemini-4-spoof", "Spoofed", "model", "claude");
        var spoofedExternal = LaneFixture("external-agy", "Spoofed External", "external", "antigravity");
        var agySnapshot = Snapshot.Parse(serializer.Serialize(new { projects = new {
            ocr = new { lanes = new[] { agyModel, spoofedModel, spoofedExternal } }
        } }), serializer);
        Check(agySnapshot.Agents.Count == 1 && agySnapshot.Agents[0].Role == "model-gemini-4-hydrogen-xhigh" &&
            agySnapshot.Agents[0].Label == "Hydrogen 4 (XHigh)" && agySnapshot.Agents[0].Started == DateTimeOffset.Parse(start),
            "canonical antigravity model lane accepted and spoofed providers rejected");
        var neon = LaneFixture("neon", "Antigravity · Neon", "core", "antigravity");
        neon["role"] = "Điều phối".Normalize(NormalizationForm.FormD);
        neon["activity"] = "Đang điều phối".Normalize(NormalizationForm.FormD);
        var claude = LaneFixture("claude", "Claude · Opus", "core", "claude");
        claude["short"] = "Opus";
        var codex = LaneFixture("codex", "Codex · gpt-6.2-sol", "core", "codex");
        codex["role"] = "Backend & Audit";
        codex["startedAt"] = start;
        var parallel = LaneFixture("codex-slot-2", "Codex · Sol 2", "parallel", "codex");
        parallel["startedAt"] = start;
        parallel["activity"] = "C:\\private";
        parallel["focus"] = "Đang đọc mã".Normalize(NormalizationForm.FormD);
        var model = LaneFixture("model-gpt-6-2-astra", "Codex · gpt-6.2-astra", "model", "codex");
        model["partial"] = true;
        var external = LaneFixture("synthesis", "Tổng hợp".Normalize(NormalizationForm.FormD));
        external["short"] = "Tổng hợp".Normalize(NormalizationForm.FormD);
        external["role"] = "Tác nhân ngoài".Normalize(NormalizationForm.FormD);
        external["activity"] = "Đang sửa mã".Normalize(NormalizationForm.FormD);
        external["focus"] = "Đang audit";
        var recent = LaneFixture("short-run", "Short run", status: "recent");
        recent["workers"] = 3;
        var unknown = LaneFixture("partially-unknown", "Partially unknown", status: "unknown");
        unknown["partial"] = true;
        var quiet = LaneFixture("quiet-lane", "Quiet lane", status: "quiet");
        quiet["partial"] = true;
        var mismatch = LaneFixture("active-mismatch", "Active mismatch", status: "recent");
        mismatch["active"] = true;
        var wrongType = LaneFixture("active-string", "Active string");
        wrongType["active"] = "true";
        var prototype = LaneFixture("bad-property", "Bad property");
        prototype["__proto__"] = true;
        var wrongRole = LaneFixture("wrong-role", "Wrong role");
        wrongRole["role"] = "Lead Coder";
        var missingRole = LaneFixture("synthesis", "Missing role");
        missingRole.Remove("role");
        var missingShort = LaneFixture("last-slot", "Missing short");
        missingShort.Remove("short");
        var wrongShort = LaneFixture("wrong-short", "Wrong short");
        wrongShort["short"] = new string('s', 17);

        var legacy = new { claude = new { active = true, model = "opus" } };
        var catalog = new[] { new { id = "lab", name = "Dự án thử".Normalize(NormalizationForm.FormD) } };
        var canonical = new
        {
            roles = legacy,
            lanes = new object[] {
                null, 1, "lane", new object[0], prototype, mismatch, wrongType, wrongRole, missingRole, missingShort, wrongShort,
                LaneFixture("constructor", "Prototype id"), LaneFixture("prototype", "Prototype id"),
                LaneFixture("__proto__", "Prototype id"), LaneFixture("bad ID", "Bad id"),
                LaneFixture("secret-lane", "Lane (.rk-fixture.)"), LaneFixture("path-lane", "C:\\private"),
                LaneFixture("wrong-kind", "Wrong kind", "worker"), LaneFixture("wrong-status", "Wrong status", status: "busy"),
                LaneFixture("wrong-provider", "Wrong provider", provider: "private"),
                LaneFixture("wrong-combination", "Wrong combination", provider: "codex"),
                LaneFixture("model-mismatch", "Model mismatch"), LaneFixture("wrong-slot", "Wrong slot", "parallel", "codex"),
                neon, claude, codex, parallel, model, external, LaneFixture("synthesis", "Duplicate"), recent, unknown,
                quiet, LaneFixture("unknown-lane", "Unknown lane", status: "unknown"),
                LaneFixture("last-slot", "Last slot"), LaneFixture("overflow", "Overflow")
            },
            delegations = new[] {
                new { id = "same-codex", target = "sol", state = "running", startedAt = start, label = "Ignore" },
                new { id = "same-parallel", target = "codex-slot-2", state = "running", startedAt = start, label = "Ignore" },
                new { id = "unrepresented", target = "unregistered", state = "running", startedAt = start, label = "C:\\private" },
                new { id = "complete", target = "unregistered", state = "ended", startedAt = start, label = "Ignore" }
            }
        };
        var snapshot = Snapshot.Parse(serializer.Serialize(new { catalog = catalog, projects = new { lab = canonical } }), serializer);
        Check(snapshot.Agents.Select(row => row.Role).SequenceEqual(new[] {
            "neon", "claude", "codex", "codex-slot-2", "model-gpt-6-2-astra", "synthesis", "last-slot", "delegation"
        }), "canonical lane ordering, validation, active filtering, capacity and delegation deduplication");
        Check(snapshot.PartialLanes == 4, "canonical partial count");
        Check(snapshot.Agents.All(row => row.Project == "Dự án thử") && snapshot.Agents[0].Focus == "Đang điều phối",
            "canonical NFC catalog, role and core activity");
        Check(snapshot.Agents[2].Label == "Codex · gpt-6.2-sol" && snapshot.Agents[2].Started == DateTimeOffset.Parse(start),
            "canonical display name and start timestamp");
        Check(snapshot.Agents[3].Focus == "Đang đọc mã" && snapshot.Agents[4].Focus == "Đang xử lý" &&
            snapshot.Agents[5].Label == "Tổng hợp" && snapshot.Agents[5].Focus == "Đang sửa mã", "canonical NFC activity and fallback");
        Check(snapshot.Agents[5].Label == "Tổng hợp" && snapshot.Agents[6].Label == "Last slot",
            "missing role or short leaves the ID and dynamic capacity available for valid siblings");
        Check(snapshot.Agents.Last().Label == "Tác nhân được giao", "canonical redacted delegation fallback");

        var invalidClaude = LaneFixture("claude", "Invalid Claude", "core", "claude");
        invalidClaude.Remove("short");
        var fallback = Snapshot.Parse(serializer.Serialize(new { projects = new {
            absent = new { roles = legacy }, invalid = new { roles = legacy, lanes = "invalid" },
            empty = new { roles = legacy, lanes = new object[0] },
            missing = new { roles = legacy, lanes = new[] { codex } },
            malformed = new { roles = legacy, lanes = new[] { invalidClaude } },
            quiet = new { roles = legacy, lanes = new[] { LaneFixture("claude", "Claude", "core", "claude", "quiet") } },
            recent = new { roles = legacy, lanes = new[] { LaneFixture("claude", "Claude", "core", "claude", "recent") } },
            unknown = new { roles = legacy, lanes = new[] { LaneFixture("claude", "Claude", "core", "claude", "unknown") } }
        } }), serializer);
        var fallbackClaude = fallback.Agents.Where(row => row.Role == "claude").ToArray();
        Check(fallbackClaude.Select(row => row.Project).SequenceEqual(new[] { "absent", "empty", "invalid", "malformed", "missing" }) &&
            fallbackClaude.All(row => row.Label == "Claude · Opus"), "per-ID fallback preserves only unrepresented legacy Claude");

        var merged = Snapshot.Parse(serializer.Serialize(new { projects = new { lab = new {
            lanes = Enumerable.Range(1, 7).Select(i => LaneFixture("extra-" + i, "Canonical", status: "quiet")).ToArray(),
            roles = new { extras = new[] {
                new { id = "extra-1", name = "Shadowed", active = true },
                new { id = "extra-8", name = "Fallback", active = true },
                new { id = "extra-9", name = "Overflow", active = true }
            } }
        } } }), serializer);
        Check(merged.Agents.Single().Role == "extra-8", "canonical and fallback extras share the dynamic lane cap");

        var first = new { id = "first", target = "sol", state = "running", startedAt = start };
        var second = new { id = "second", target = "sol", state = "running", startedAt = start };
        var delegations = new[] { first, first, second, second };
        var parallelDelegations = Snapshot.Parse(serializer.Serialize(new { projects = new {
            delegated = new { delegations = delegations },
            matched = new { lanes = new[] { codex }, delegations = delegations }
        } }), serializer);
        Check(parallelDelegations.Agents.Where(row => row.Project == "delegated").Select(row => row.Key).Distinct().Count() == 2 &&
            parallelDelegations.Agents.Count(row => row.Project == "delegated") == 2,
            "same-time Sol delegations deduplicate by ID");
        var matched = parallelDelegations.Agents.Where(row => row.Project == "matched").ToArray();
        Check(matched.Select(row => row.Role).SequenceEqual(new[] { "codex", "delegation" }) &&
            matched[0].Key != matched[1].Key, "one Codex lane absorbs only one distinct same-time delegation");

        var dateOnly = LaneFixture("date-only", "Date only");
        dateOnly["startedAt"] = "2026-12-03";
        var offset = LaneFixture("with-offset", "With offset");
        offset["startedAt"] = "2026-12-03T15:00:00.125000000+07:00";
        var timestamps = Snapshot.Parse(serializer.Serialize(new { projects = new { lab = new {
            lanes = new[] { dateOnly, offset },
            roles = new { codex = new { active = true, startedAt = "2026-12-03" } }
        } } }), serializer);
        Check(timestamps.Agents[0].Started == null && timestamps.Agents[0].Elapsed(DateTimeOffset.Parse(start)) == -1 &&
            timestamps.Agents[1].Started == DateTimeOffset.Parse(start).AddMilliseconds(125) &&
            timestamps.Agents[2].Started.HasValue, "strict ISO start time for canonical lanes with legacy date compatibility");
    }

    private static void CheckUnverifiedWatchdog(DateTimeOffset now, JavaScriptSerializer serializer)
    {
        Func<string, bool, Snapshot> readLane = (status, partial) =>
        {
            var lane = LaneFixture("codex", "Codex", "core", "codex", status);
            lane["startedAt"] = "2026-12-03T08:00:00Z";
            lane["partial"] = partial;
            return Snapshot.Parse(serializer.Serialize(new { projects = new { lab = new { lanes = new[] { lane } } } }), serializer);
        };
        var ledger = new AlertLedger();
        var running = readLane("running", false);
        var partialRun = readLane("running", true);
        Check(new AlertLedger().Update(partialRun, ServerMode.Running, 0, now, false).Count == 0,
            "unverified running lane cannot raise a new watchdog");
        Check(ledger.Update(running, ServerMode.Running, 0, now, false).Count == 1, "watchdog fires for verified run");
        foreach (var unverified in new[] { readLane("unknown", false), readLane("quiet", true), partialRun })
        {
            Check(ledger.Update(unverified, ServerMode.Running, 0, now, false).Count == 0 && ledger.HasWatchdog,
                "unverified lane preserves watchdog without alerting");
            Check(ledger.Update(running, ServerMode.Running, 0, now, false).Count == 0,
                "same run does not re-alert after lane becomes verified");
        }
        Check(ledger.Update(readLane("quiet", false), ServerMode.Running, 0, now, false).Count == 0 && !ledger.HasWatchdog &&
            ledger.Update(running, ServerMode.Running, 0, now, false).Count == 1, "verified quiet re-arms the watchdog");
        var legacy = Snapshot.Parse(@"{""projects"":{""lab"":{""roles"":{""neon"":{""partial"":true}}}}}", serializer);
        Check(legacy.UnverifiedLanePrefixes.SetEquals(new[] { "lab\0neon\0" }), "legacy partial Neon is unverified");
    }

    private static void CheckFixture(List<string> passed)
    {
        string repo = Path.Combine(Path.GetTempPath(), "Izu Tray & %PATH% ! fixture " + Guid.NewGuid().ToString("N"));
        string launcher = Path.Combine(repo, Program.LauncherPath);
        string lab = Path.Combine(repo, @"runs\phase3a-lab");
        string stdout = Path.Combine(lab, "desktop-control.out.log");
        string stderr = Path.Combine(lab, "desktop-control.err.log");
        Directory.CreateDirectory(Path.GetDirectoryName(launcher));
        try
        {
            string parsed;
            Check(!Program.TryGetRepo(new[] { "--repo" }, out parsed) &&
                !Program.TryGetRepo(new[] { "--repo", "--show" }, out parsed) &&
                !Program.TryGetRepo(new[] { "--repo", repo }, out parsed), "invalid repo arguments");
            File.WriteAllText(launcher, "$ErrorActionPreference = 'Stop'\r\nWrite-Host 'fixture host output'\r\n"
                + "cmd.exe /d /c 'echo fixture native stderr 1>&2'\r\nWrite-Output 'fixture stdout'\r\nthrow 'fixture stderr'\r\n");
            Check(Program.TryGetRepo(new[] { "--repo", repo, "--show" }, out parsed) && parsed == repo, "valid repo argument");
            Check(!Program.TryGetRepo(new[] { "--repo", repo, "--repo" }, out parsed), "duplicate repo argument");
            passed.Add("repo-arguments");

            using (var child = ServerMonitor.StartLauncher(repo))
            {
                if (!child.WaitForExit(5000))
                {
                    child.Kill();
                    child.WaitForExit(2000);
                    throw new InvalidOperationException("launcher failed to exit");
                }
                Check(child.ExitCode == 1, "launcher exit code");
            }
            string output = File.ReadAllText(stdout);
            string error = File.ReadAllText(stderr);
            Check(output.Contains("fixture stdout") && output.Contains("fixture host output") &&
                error.Contains("fixture stderr") && error.Contains("fixture native stderr") &&
                !output.Contains("fixture stderr") && !output.Contains("fixture native stderr") &&
                ServerMonitor.StartFailure.Contains("desktop-control.err.log"), "launcher logs");
            passed.Add("launcher-logs");

            CheckTeardown(repo);
            passed.Add("teardown");
        }
        finally
        {
            File.Delete(launcher);
            Directory.Delete(Path.GetDirectoryName(launcher));
            if (Directory.Exists(lab))
            {
                File.Delete(stdout);
                File.Delete(stderr);
                Directory.Delete(lab);
                Directory.Delete(Path.GetDirectoryName(lab));
            }
            Directory.Delete(repo);
        }
    }

    private static void CheckTeardown(string repo)
    {
        using (var image = new TrayIconImage(Theme.Green, 16))
            image.Dispose();
        using (var telemetry = new Telemetry())
        {
            telemetry.Dispose();
            telemetry.SetServer(1);
        }
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        foreach (bool stop in new[] { false, true })
        {
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset))
            using (var app = new TrayApp(repo, signal, false, delegate { return new Listener(ServerMode.Off); }))
            using (var timer = new System.Windows.Forms.Timer { Interval = stop ? 4000 : 1 })
            {
                bool timedOut = false;
                timer.Tick += delegate
                {
                    timer.Stop();
                    timedOut = stop;
                    app.ExitThread();
                };
                if (stop) app.Request(ServerAction.StopAndExit);
                timer.Start();
                Application.Run(app);
                app.Dispose();
                Check(!timedOut, "stop and exit teardown");
            }
        }
    }

    private static void CheckBrowserGuard()
    {
        foreach (ServerMode mode in Enum.GetValues(typeof(ServerMode)))
        {
            bool opened = false, showedPopup = false;
            TrayApp.OpenWhenRunning(mode, delegate { opened = true; }, delegate { showedPopup = true; });
            Check(opened == (mode == ServerMode.Running) && showedPopup != opened, "browser route for " + mode);
        }
    }

    private static void CheckTrayPalette()
    {
        Check(Theme.AgentAccent("neon") == Color.FromArgb(0xD4, 0x9A, 0x2A) &&
            Theme.AgentAccent("claude") == Color.FromArgb(0x34, 0xD3, 0x99) &&
            Theme.AgentAccent("codex") == Color.FromArgb(0x60, 0xA5, 0xFA), "core agent accents");
        Check(new[] { "hydrogen", "cursor", "external", "delegation" }.All(role =>
            Theme.AgentAccent(role) == Color.FromArgb(0x22, 0xD3, 0xEE)), "dynamic agent accents");
        Check(!typeof(Theme).Assembly.GetReferencedAssemblies().Any(assembly =>
            assembly.Name.IndexOf("WebView2", StringComparison.OrdinalIgnoreCase) >= 0), "native tray dependencies");
    }

    private static void CheckMiniHud(DateTimeOffset now, JavaScriptSerializer serializer)
    {
        CheckHudPreferences();
        CheckHudMenuInput();

        var work = new Rectangle(0, 0, 1920, 1040);
        Func<int, int, int, Rectangle> snap = (x, y, height) =>
            MiniHud.SnapAndClamp(new Rectangle(x, y, 300, height), work, 16, 14);
        Check(snap(-500, -500, 32) == new Rectangle(14, 14, 300, 32) &&
            snap(5000, 5000, 32) == new Rectangle(1606, 994, 300, 32), "HUD off-screen clamp");
        Check(snap(16, 500, 32).X == 14 && snap(17, 500, 32).X == 17 && snap(1604, 500, 32).X == 1606 &&
            snap(1603, 500, 32).X == 1603 && snap(500, 16, 32).Y == 14 && snap(500, 992, 32).Y == 994 &&
            snap(500, 991, 32).Y == 991, "HUD 16px edge snap");
        Check(snap(500, 994, 130) == new Rectangle(500, 896, 300, 130), "HUD grows upward at the bottom edge");
        Check(MiniHud.SnapAndClamp(new Rectangle(-2500, 950, 300, 130), new Rectangle(-1920, 0, 1920, 1040), 0, 0) ==
            new Rectangle(-1920, 910, 300, 130), "HUD clamp on a negative-origin monitor");
        var pillSize = new Size(268, 32);
        Check(MiniHud.AnchorFor(new Rectangle(500, 896, 300, 130), work, pillSize, 14) == new Point(500, 994) &&
            MiniHud.AnchorFor(new Rectangle(500, 400, 300, 130), work, pillSize, 14) == new Point(500, 400) &&
            MiniHud.AnchorFor(new Rectangle(1510, 896, 396, 130), work, pillSize, 14) == new Point(1638, 994), "HUD drop anchor");

        Func<string, string, int, AgentRow> row = (role, label, seconds) =>
            new AgentRow(role + label, "Izu Office", label, "Đang xử lý", role, now.AddSeconds(-seconds));
        var neon = row("neon", "Antigravity · Neon", 900);
        var sonnet = row("claude", "Claude · Sonnet", 45);
        var sol = row("codex", "Codex · Sol", 312);
        var luna = row("luna", "Codex · Luna", 400);
        var extra = row("extra", "Tổng hợp", 10);
        Func<AgentRow[], Snapshot> snapshotOf = agents =>
        {
            var result = Snapshot.Parse("{\"projects\":{}}", serializer);
            result.Agents.AddRange(agents);
            return result;
        };
        Func<ServerMode, Snapshot, bool, string> pill = (mode, snapshot, old) =>
            MiniHud.FormatPillSummary(mode, new TelemetryReading(snapshot, old), now);
        Check(pill(ServerMode.Running, snapshotOf(new[] { sonnet }), false) == "1 chạy · Sonnet 00p 45s", "HUD single agent");
        Check(pill(ServerMode.Running, snapshotOf(new[] { neon, sonnet, sol }), false) == "3 chạy · Sol 05p 12s",
            "HUD overdue priority");
        Check(pill(ServerMode.Running, snapshotOf(new[] { sol, luna }), false) == "2 chạy · Luna 06p 40s", "HUD longest overdue");
        Check(pill(ServerMode.Running, snapshotOf(new[] { neon, sonnet }), false) == "2 chạy · Sonnet 00p 45s" &&
            pill(ServerMode.Running, snapshotOf(new[] { neon }), false) == "1 chạy · Neon 15p 00s", "HUD lead fallback");
        Check(pill(ServerMode.Running, snapshotOf(new AgentRow[0]), false) == "Đang chạy · 0 chạy" &&
            pill(ServerMode.Running, null, false) == "Đang chờ dữ liệu…", "HUD idle");
        Check(pill(ServerMode.Running, snapshotOf(new[] { sonnet, sol }), true) == "2 chạy · Cũ >20s" &&
            pill(ServerMode.Running, snapshotOf(new AgentRow[0]), true) == "Cũ >20s", "HUD stale");
        Check(pill(ServerMode.Off, null, false) == "Đã tắt" && pill(ServerMode.Occupied, null, false) == "Cổng 4173 bận" &&
            pill(ServerMode.Starting, null, false) == "Đang khởi động…" &&
            pill(ServerMode.Unknown, null, false) == "Chưa rõ trạng thái", "HUD server states");

        var all = new[] { neon, sonnet, sol, extra, luna };
        var visible = MiniHud.SelectVisibleRows(all, now, MiniHud.MaxRows);
        Check(MiniHud.MaxRows == 4 && visible.SequenceEqual(new[] { sol, luna, neon, sonnet }) &&
            all.Length - visible.Count == 1, "HUD visible rows");
        Check(MiniHud.SelectVisibleRows(new[] { sonnet }, now, MiniHud.MaxRows).Single() == sonnet, "HUD short list");

        long monotonicMs = 0;
        bool hovered = false;
        using (var hud = new MiniHud(delegate { }, delegate { }, delegate { }, delegate { },
            () => monotonicMs, () => hovered))
        {
            Check(hud.ActivationSuppressed, "HUD shows without activation");
            Check(Native.SendMessage(hud.Handle, 0x0021, IntPtr.Zero, IntPtr.Zero) == (IntPtr)3, "HUD refuses mouse activation");
            var observed = new TelemetryReading(snapshotOf(all), false);
            hud.Render(ServerMode.Running, observed, now, true);
            hud.Place(work);
            Rectangle initial = hud.Bounds;
            Check(initial.Width == hud.CollapsedWidth && work.Contains(initial) && initial.Right < work.Right &&
                initial.Top > work.Top, "HUD default position");
            hud.Expanded = true;
            hud.Place(work);
            Check(hud.Width == hud.ExpandedWidth && work.Contains(hud.Bounds) && hud.Right == initial.Right &&
                hud.Top == initial.Top && !hud.FlowAnimationActive, "HUD default expansion and hidden timer");
            hud.Expanded = false;
            hud.PillAnchor = new Point(work.Right - initial.Width, work.Bottom - initial.Height);
            hud.Place(work);
            Rectangle low = hud.Bounds;
            hud.Expanded = true;
            hud.Place(work);
            Check(work.Contains(hud.Bounds) && hud.Width == hud.ExpandedWidth && hud.Width > low.Width &&
                hud.Height > low.Height && hud.Bottom == low.Bottom && hud.Right == low.Right, "HUD expands upward and leftward");
            int freshHeight = hud.Height;
            using (var bitmap = new Bitmap(hud.Width, hud.Height))
                hud.DrawToBitmap(bitmap, new Rectangle(Point.Empty, hud.Size));
            hud.Show();
            Check(hud.Visible && hud.FlowAnimationActive, "visible expanded HUD animates");
            hud.Render(ServerMode.Running, new TelemetryReading(observed.Snapshot, true), now, false);
            Check(!hud.FlowAnimationActive, "rendering stale telemetry stops animation immediately");
            hud.Place(work);
            Check(hud.Height > freshHeight, "HUD stale row");
            hud.Render(ServerMode.Running, observed, now, false);
            Check(hud.FlowAnimationActive, "fresh HUD resumes animation");
            hud.Render(ServerMode.Running, new TelemetryReading(snapshotOf(new AgentRow[0]), false), now, false);
            Check(!hud.FlowAnimationActive, "rendering an empty snapshot stops animation immediately");
            hud.Render(ServerMode.Running, observed, now, false);
            hud.Expanded = false;
            Check(!hud.FlowAnimationActive, "collapsing stops animation immediately");
            hud.Place(work);
            hud.Expanded = true;
            Check(hud.FlowAnimationActive, "expanding resumes animation");
            hud.Hide();
            Check(!hud.FlowAnimationActive, "hiding stops animation");
            hud.Expanded = false;
            hud.Place(work);
            Check(hud.Bounds == low && !hud.Visible, "HUD collapses to its anchor");
            hud.Expanded = true;
            hud.Place(work);
            hud.Show();

            Action<long> tick = at =>
            {
                monotonicMs = at;
                hud.Render(ServerMode.Running, observed, now, true);
                hud.Place(work);
            };
            Func<double, bool> hasOpacity = value => Math.Abs(hud.Opacity - value) < 0.00001;
            Func<bool> atRest = () => !hud.IsDimmed && hasOpacity(0.88) && hud.FlowAnimationActive;
            Check(hud.AutoDimEnabled && atRest() && hud.AutoDimTimersActive, "HUD awake at 0ms");
            tick(29999);
            Check(atRest(), "HUD awake at 29999ms");
            tick(30000);
            Check(hud.IsDimmed && hasOpacity(0.88) && !hud.FlowAnimationActive && hud.AutoDimTimersActive,
                "HUD starts fade and pauses flow at 30000ms");
            for (int elapsed = 33; elapsed <= 297; elapsed += 33)
            {
                double previous = hud.Opacity;
                tick(30000 + elapsed);
                Check(hasOpacity(previous), "HUD ticks leave the fade to its timer");
                hud.AdvanceFade();
                Check(hud.Opacity < previous && (elapsed < 280 ? hud.Opacity > 0.15 : hasOpacity(0.15)),
                    "HUD fades monotonically to 0.15");
            }
            tick(35000);
            Check(hud.IsDimmed && hasOpacity(0.15) && !hud.FlowAnimationActive && !hud.AutoDimTimersActive,
                "HUD holds dim opacity across render and place");
            hud.Wake();
            Check(atRest(), "HUD watchdog wakes immediately at rest opacity");
            tick(64999);
            Check(atRest(), "HUD watchdog resets the full countdown");
            tick(65000);
            Check(hud.IsDimmed, "HUD dims again 30s after watchdog wake");
            hud.AutoDimEnabled = false;
            Check(atRest() && !hud.AutoDimTimersActive, "disabling auto-dim cancels the fade and resumes flow");
            tick(96000);
            Check(atRest(), "HUD stays awake when auto-dim is disabled");

            hud.AutoDimEnabled = true;
            tick(126000);
            hovered = true;
            hud.Place(work);
            Check(!hud.IsDimmed && hasOpacity(1.0) && hud.FlowAnimationActive, "hover cancels dimming immediately");
            tick(157000);
            Check(!hud.IsDimmed && hasOpacity(1.0), "HUD stays awake while hovered");
            hovered = false;
            hud.Place(work);
            Check(atRest(), "leaving hover restores rest opacity");
            tick(186999);
            Check(atRest(), "leaving hover starts a full countdown");
            hud.MenuOpen = true;
            tick(218000);
            Check(atRest() && !hud.AutoDimTimersActive, "HUD stays awake while its menu is open");
            hud.MenuOpen = false;
            tick(248000);
            Check(hud.IsDimmed && hud.AutoDimTimersActive, "closing HUD menu rearms dimming");
            hud.Hide();
            Check(!hud.IsDimmed && !hud.AutoDimTimersActive && !hud.FlowAnimationActive, "hiding cancels dimming and stops timers");
            tick(280000);
            hud.Show();
            Check(atRest() && hud.AutoDimTimersActive, "showing HUD starts awake with a fresh countdown");
            tick(310000);
            Check(hud.IsDimmed && hud.AutoDimTimersActive, "HUD has an active fade before disposal");
            hud.Dispose();
            Check(hud.IsDisposed && !hud.FlowAnimationActive && !hud.AutoDimTimersActive, "HUD dispose stops all timers");
        }
    }

    private static void CheckHudPreferences()
    {
        string repo = Path.Combine(Path.GetTempPath(), "Izu Tray HUD fixture " + Guid.NewGuid().ToString("N"));
        string runs = Path.Combine(repo, "runs");
        string lab = Path.Combine(runs, "phase3a-lab");
        string state = Path.Combine(lab, "izu-tray-state.json");
        Directory.CreateDirectory(lab);
        try
        {
            var missing = TrayState.ReadPreferences(state);
            Check(!missing.Muted && !missing.HudPinned && !missing.HudExpanded && missing.HudAutoDim &&
                missing.HudX == null && missing.HudY == null, "HUD defaults");
            TrayState.Write(state, new TrayPreferences
                { HudPinned = true, HudExpanded = true, HudAutoDim = false, HudX = -1500, HudY = 20 });
            TrayState.Write(state, true);
            var saved = TrayState.ReadPreferences(state);
            Check(saved.Muted && saved.HudPinned && saved.HudExpanded && !saved.HudAutoDim &&
                saved.HudX == -1500 && saved.HudY == 20 && !File.Exists(state + ".tmp"), "HUD preferences round-trip with auto-dim off");
            saved.HudAutoDim = true;
            TrayState.Write(state, saved);
            Check(TrayState.ReadPreferences(state).HudAutoDim && File.ReadAllText(state).Contains("\"hudAutoDim\":true"),
                "HUD preferences round-trip with auto-dim on");
            using (var signal = new EventWaitHandle(true, EventResetMode.AutoReset))
            using (var app = new TrayApp(repo, signal, false, delegate { return new Listener(ServerMode.Off); }))
                Check(!signal.WaitOne(0) && !app.PopupVisible && !app.HudVisible,
                    "headless app consumes the show signal and keeps the popup and pinned HUD hidden");
            File.WriteAllText(state, "{\"muted\":true}");
            var legacy = TrayState.ReadPreferences(state);
            Check(legacy.Muted && !legacy.HudPinned && !legacy.HudExpanded && legacy.HudAutoDim && legacy.HudX == null,
                "legacy tray state");
            File.WriteAllText(state, "{\"hudAutoDim\":\"false\"}");
            Check(TrayState.ReadPreferences(state).HudAutoDim, "invalid auto-dim value defaults to on");
            File.WriteAllText(state, "{");
            var corrupt = TrayState.ReadPreferences(state);
            Check(!corrupt.Muted && !corrupt.HudPinned && corrupt.HudAutoDim, "corrupt tray state");
        }
        finally
        {
            File.Delete(state);
            Directory.Delete(lab);
            Directory.Delete(runs);
            Directory.Delete(repo);
        }
    }

    private static void CheckHudMenuInput()
    {
        var transitions = new Dictionary<int, short> { { 0x01, 1 }, { 0x02, 1 }, { 0x04, 1 }, { (int)Keys.Escape, 1 } };
        Func<int, short> read = key =>
        {
            short state = transitions[key];
            transitions[key] = (short)(state & ~1);
            return state;
        };
        TrayApp.FlushHudMenuInput(read);
        Check(transitions.Values.All(state => state == 0), "HUD menu clears pre-opening key transitions");
        foreach (int button in new[] { 0x01, 0x02, 0x04 })
        {
            transitions[button] = 1;
            Check(!TrayApp.HudMenuInputDismisses(read, false) && !TrayApp.HudMenuInputDismisses(read, true),
                "an inside tap is consumed without closing the HUD menu");
            transitions[button] = 1;
            Check(TrayApp.HudMenuInputDismisses(read, true), "a fast outside tap closes the HUD menu");
        }
        transitions[(int)Keys.Escape] = 1;
        Check(TrayApp.HudMenuInputDismisses(read, false), "a fast Escape tap closes the HUD menu");
        transitions[0x01] = short.MinValue;
        Check(TrayApp.HudMenuInputDismisses(read, true), "a held outside button still closes the HUD menu");
    }

    private static void CheckTransport()
    {
        // Use an ephemeral loopback port. The live lab and interactive tray are never contacted.
        var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        try
        {
            int port = ((IPEndPoint)server.LocalEndpoint).Port;
            using (var process = Process.GetCurrentProcess())
                Check(Listener.ReadPort(port).Pid == process.Id, "IPv4 listener owner");
            using (var telemetry = new Telemetry("http://127.0.0.1:" + port))
            {
                telemetry.SetServer(1);
                using (var first = Accept(server, "stream", port))
                    WriteResponse(first, "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");

                const string poll = "{\"projects\":{\"fixture\":{}}}";
                using (var fallback = Accept(server, "watch", port))
                    WriteResponse(fallback, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: "
                        + poll.Length + "\r\n\r\n" + poll);
                Check(SpinWait.SpinUntil(delegate
                {
                    var current = telemetry.Reading.Snapshot;
                    return current != null && current.Projects == 1;
                }, 1500), "watch fallback");

                using (var retry = Accept(server, "stream", port))
                {
                    WriteResponse(retry, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
                        + ": heartbeat\r\nevent: snapshot\r\ndata: {\"projects\":{}}\r\n\r\n");
                    Check(SpinWait.SpinUntil(delegate
                    {
                        var current = telemetry.Reading.Snapshot;
                        return current != null && current.Projects == 0;
                    }, 1500), "SSE recovery");
                    telemetry.SetServer(0);
                    var cleared = telemetry.Reading;
                    Check(cleared.Snapshot == null && !cleared.IsStale, "discard snapshot after ownership changes");
                }
            }
        }
        finally { server.Stop(); }

        CheckStreamFallback("SSE heartbeat without snapshot", 800, delegate(TcpClient stream, TcpListener listener)
        {
            var waiting = Stopwatch.StartNew();
            while (waiting.ElapsedMilliseconds < 1500 && !listener.Server.Poll(0, SelectMode.SelectRead))
            {
                WriteResponse(stream, ": heartbeat\n\n");
                if (listener.Server.Poll(100000, SelectMode.SelectRead)) break;
            }
        });
        CheckStreamFallback("oversized unterminated SSE line", 15000, delegate(TcpClient stream, TcpListener listener)
        {
            WriteResponse(stream, ":" + new string('x', Json.Limit + 4096));
        });
        CheckStreamFallback("oversized SSE event", 15000, delegate(TcpClient stream, TcpListener listener)
        {
            string line = "data: " + new string('x', Json.Limit / 2) + "\n";
            WriteResponse(stream, line + line);
        });
        CheckStreamFallback("deadline after the last valid SSE snapshot", 1200, delegate(TcpClient stream, TcpListener listener)
        {
            for (int i = 0; i < 5; i++)
            {
                WriteResponse(stream, "event: snapshot\r\ndata: {\"projects\":{}}\r\n\r\n");
                Check(!listener.Server.Poll(350000, SelectMode.SelectRead), "valid snapshots must refresh the deadline");
            }
        });
    }

    private static void CheckStreamFallback(string check, int staleMilliseconds, Action<TcpClient, TcpListener> send)
    {
        var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        try
        {
            int port = ((IPEndPoint)server.LocalEndpoint).Port;
            using (var telemetry = new Telemetry("http://127.0.0.1:" + port, staleMilliseconds))
            {
                telemetry.SetServer(1);
                using (var stream = Accept(server, "stream", port))
                {
                    stream.SendTimeout = 2000;
                    WriteResponse(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
                    try { send(stream, server); }
                    catch (IOException) { } // The client can abort while the fixture is still writing.
                    Check(server.Server.Poll(3000000, SelectMode.SelectRead), check + " never fell back to watch");
                    const string poll = "{\"projects\":{\"fixture\":{}}}";
                    using (var fallback = Accept(server, "watch", port))
                        WriteResponse(fallback, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: "
                            + poll.Length + "\r\n\r\n" + poll);
                    Check(SpinWait.SpinUntil(delegate
                    {
                        var current = telemetry.Reading.Snapshot;
                        return current != null && current.Projects == 1;
                    }, 1500), check + " watch snapshot");
                }
            }
        }
        finally { server.Stop(); }
    }

    private static void CheckStaleTelemetry(DateTimeOffset now)
    {
        const string headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
        const string projects = "\"fixture\":{\"roles\":{\"codex\":{\"active\":true,\"startedAt\":\"2026-12-03T08:00:00Z\"},"
            + "\"claude\":{\"active\":true,\"startedAt\":\"2026-12-03T08:00:01Z\"}}}";
        const string first = "event: snapshot\r\ndata: {\"projects\":{" + projects + "}}\r\n\r\n";
        const string next = "event: snapshot\r\ndata: {\"projects\":{" + projects + ",\"second\":{}}}\r\n\r\n";
        const string empty = "event: snapshot\r\ndata: {\"projects\":{}}\r\n\r\n";
        var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        try
        {
            int port = ((IPEndPoint)server.LocalEndpoint).Port;
            using (var changedSignal = new AutoResetEvent(false))
            using (var telemetry = new Telemetry("http://127.0.0.1:" + port, staleAfterMilliseconds: 750,
                updated: delegate { changedSignal.Set(); }))
            {
                telemetry.SetServer(1);
                using (var stream = Accept(server, "stream", port))
                {
                    WriteResponse(stream, headers + first);
                    Check(changedSignal.WaitOne(1500), "initial telemetry snapshot notification");
                    var fresh = telemetry.Reading;
                    Check(!fresh.IsStale && fresh.Snapshot.Agents.Count == 2, "fresh telemetry reading");
                    var ledger = new AlertLedger();
                    Check(ledger.Update(fresh.Snapshot, ServerMode.Running, 0, now, false, fresh.IsStale).Count == 1 &&
                        ledger.HasWatchdog, "initial watchdog alert");

                    Check(changedSignal.WaitOne(2500), "stale notification without further snapshots");
                    var stale = telemetry.Reading;
                    Check(stale.IsStale && ReferenceEquals(fresh.Snapshot, stale.Snapshot), "retain snapshot while stale");
                    var later = now.AddSeconds(1);
                    Check(ledger.Update(stale.Snapshot, ServerMode.Running, 0, later, false, stale.IsStale).Count == 0 &&
                        ledger.HasWatchdog, "stale reading suppresses new alerts and preserves the watchdog");

                    WriteResponse(stream, next);
                    Check(changedSignal.WaitOne(1500), "recovered telemetry notification");
                    var recovered = telemetry.Reading;
                    Check(recovered.Snapshot != null && recovered.Snapshot.Projects == 2 && !recovered.IsStale,
                        "fresh snapshot clears staleness");
                    Check(ledger.Update(recovered.Snapshot, ServerMode.Running, 0, later, false, recovered.IsStale).Single() ==
                        "Có tác nhân chạy quá 5 phút. Bấm để mở Izu Office." &&
                        ledger.Update(recovered.Snapshot, ServerMode.Running, 0, later, false).Count == 0,
                        "recovery alerts once for newly overdue agents");

                    WriteResponse(stream, empty);
                    Check(changedSignal.WaitOne(1500), "empty snapshot notification");
                    var noAgents = telemetry.Reading;
                    Check(noAgents.Snapshot != null && noAgents.Snapshot.Agents.Count == 0 && !noAgents.IsStale,
                        "notification sees the fresh empty snapshot");

                    telemetry.SetServer(2);
                    Check(changedSignal.WaitOne(0), "PID replacement notification");
                    var changed = telemetry.Reading;
                    Check(changed.Snapshot == null && !changed.IsStale, "PID replacement clears the reading");
                }
                using (var stream = Accept(server, "stream", port))
                {
                    WriteResponse(stream, headers + first);
                    Check(changedSignal.WaitOne(1500) && telemetry.Reading.Snapshot != null, "replacement owner snapshot notification");
                    Check(changedSignal.WaitOne(2500) && telemetry.Reading.IsStale, "replacement owner stale notification");
                    telemetry.SetServer(0);
                    Check(changedSignal.WaitOne(0), "server stop notification");
                    var stopped = telemetry.Reading;
                    Check(stopped.Snapshot == null && !stopped.IsStale, "stopping clears stale telemetry");
                }
            }
        }
        finally { server.Stop(); }
    }

    private static TcpClient Accept(TcpListener server, string endpoint, int port)
    {
        Check(server.Server.Poll(5000000, SelectMode.SelectRead), "request for " + endpoint);
        var client = server.AcceptTcpClient();
        try
        {
            var stream = client.GetStream();
            stream.ReadTimeout = 2000;
            using (var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true))
            {
                Check(reader.ReadLine() == "GET /__izu/" + endpoint + " HTTP/1.1", "request path");
                bool host = false, origin = false;
                string line;
                while (!string.IsNullOrEmpty(line = reader.ReadLine()))
                {
                    host |= string.Equals(line, "Host: 127.0.0.1:" + port, StringComparison.OrdinalIgnoreCase);
                    origin |= line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase);
                }
                Check(host && !origin, "loopback request headers");
            }
            return client;
        }
        catch
        {
            client.Dispose();
            throw;
        }
    }

    private static void WriteResponse(TcpClient client, string response)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(response);
        client.GetStream().Write(bytes, 0, bytes.Length);
    }
}
