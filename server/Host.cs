// Hide and Seek Mansion: the host program.
// One small .exe that serves the game to every device on the same Wi-Fi and referees each round.
// Plain .NET Framework 4.8 / C# 5, so it runs on any Windows 10 or 11 computer with nothing to install.
using System; using System.Collections; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.IO; using System.Linq;
using System.Net; using System.Net.NetworkInformation; using System.Net.Sockets; using System.Reflection; using System.Runtime.InteropServices; using System.Security.Cryptography;
using System.Text; using System.Threading; using System.Web.Script.Serialization; using System.Windows.Forms;
using D = System.Collections.Generic.Dictionary<string, object>;

[assembly: AssemblyTitle("Hide and Seek Mansion")]
[assembly: AssemblyProduct("Hide and Seek Mansion")]
[assembly: AssemblyVersion("1.0.0.0")]

class WebFile { public byte[] Data; public bool Gz; public string Type, Tag; }
class Spot { public int I; public string Id, Name, Prep, Room; public double X, Y, Z; public string[] Clues; public int Used; }

// ------------------------------------------------------------------ one WebSocket connection
class Conn {
  readonly NetworkStream net; readonly TcpClient tcp; readonly Queue<byte[]> q = new Queue<byte[]>(); bool closed;
  public Player P; public long LastSeen = Clock.Now;
  public Conn(TcpClient t, NetworkStream s) { tcp = t; net = s; var th = new Thread(Writer) { IsBackground = true }; th.Start(); }
  public int Waiting { get { lock (q) return q.Count; } }
  public void Send(string s) { Frame(1, Encoding.UTF8.GetBytes(s)); }
  public void Frame(int op, byte[] b) {
    byte[] h = b.Length < 126 ? new byte[] { (byte)(128 | op), (byte)b.Length } : b.Length < 65536 ? new byte[] { (byte)(128 | op), 126, (byte)(b.Length >> 8), (byte)b.Length }
      : new byte[] { (byte)(128 | op), 127, 0, 0, 0, 0, (byte)(b.Length >> 24), (byte)(b.Length >> 16), (byte)(b.Length >> 8), (byte)b.Length };
    var f = new byte[h.Length + b.Length]; Buffer.BlockCopy(h, 0, f, 0, h.Length); Buffer.BlockCopy(b, 0, f, h.Length, b.Length);
    lock (q) { if (closed) return; if (q.Count > 600) { closed = true; Monitor.PulseAll(q); try { tcp.Close(); } catch { } return; } q.Enqueue(f); Monitor.PulseAll(q); }
  }
  void Writer() {
    try { while (true) { byte[] f; lock (q) { while (q.Count == 0 && !closed) Monitor.Wait(q); if (q.Count == 0) break; f = q.Dequeue(); } net.Write(f, 0, f.Length); } } catch { }
    Close();
  }
  public void Close() { lock (q) { closed = true; Monitor.PulseAll(q); } try { tcp.Close(); } catch { } }
  static bool Fill(Stream s, byte[] b, int n) { int o = 0; while (o < n) { int r = s.Read(b, o, n - o); if (r <= 0) return false; o += r; } return true; }
  // returns the next text message, or null when the connection has ended
  public string Read() {
    var h = new byte[8]; var acc = new MemoryStream();
    while (true) {
      if (!Fill(net, h, 2)) return null; int op = h[0] & 15; bool fin = (h[0] & 128) != 0, mask = (h[1] & 128) != 0; long len = h[1] & 127;
      if (len == 126) { if (!Fill(net, h, 2)) return null; len = h[0] << 8 | h[1]; } else if (len == 127) return null;
      if (!mask || len + acc.Length > 16384) return null; var m = new byte[4]; if (!Fill(net, m, 4)) return null;
      var d = new byte[len]; if (!Fill(net, d, (int)len)) return null; for (int i = 0; i < len; i++) d[i] ^= m[i & 3];
      LastSeen = Clock.Now;
      if (op == 8) return null; if (op == 9) { Frame(10, d); continue; } if (op == 10) continue;
      acc.Write(d, 0, d.Length); if (fin) return Encoding.UTF8.GetString(acc.ToArray());
    }
  }
}
static class Clock { static readonly Stopwatch w = Stopwatch.StartNew(); public static long Now { get { return w.ElapsedMilliseconds; } } }

class Player {
  public int Id; public string Key, Name; public Conn C; public bool Host, Ready; public long Gone;
  public string Role = "hider";             // what the host chose: hider, seeker or watch
  public string Now = "watch";              // in this round: hider, seeker, out or watch
  public double X = 1, Y, Z = 6, W, T; public string Room = "garden";
  public Spot In; public long InSince, CluedAt, FoundAt; public int Clued; public string FoundBy, FoundIn; public bool Left;
  public Dictionary<int, long> Rest = new Dictionary<int, long>(); public long NextLook;
}

// ------------------------------------------------------------------ the referee
class Game {
  public readonly object L = new object(); readonly JavaScriptSerializer js = new JavaScriptSerializer(); readonly Random rnd = new Random();
  public readonly List<Player> All = new List<Player>(); public readonly List<Spot> Spots = new List<Spot>(); readonly Dictionary<string, string[]> rooms = new Dictionary<string, string[]>();
  public string Token; public string[] Addr = new string[0]; public string Phase = "lobby"; int nextId = 1; long until, nextClue, seekStart; Player lastClued; bool dirty; long lobbyAt;
  readonly List<D> clueLog = new List<D>(); D result; public double Speed = 1;     // Speed is only used by the tests
  readonly D cfg = new D { { "hide", 45 }, { "round", 300 }, { "clue", 30 }, { "area", "house" }, { "after", "watch" }, { "time", "day" } };
  static readonly Dictionary<string, object[]> Allowed = new Dictionary<string, object[]> { { "hide", new object[] { 20, 30, 45, 60, 90 } }, { "round", new object[] { 120, 180, 300, 480, 600 } }, { "clue", new object[] { 15, 20, 30, 45, 60 } },
    { "area", new object[] { "ground", "house", "all" } }, { "after", new object[] { "watch", "seek" } }, { "time", new object[] { "day", "dusk", "night" } } };
  const int RestMs = 45000, MaxPlayers = 40;

  public Game(string spotsJson) {
    var o = js.Deserialize<D>(spotsJson);
    foreach (var kv in (D)o["rooms"]) rooms[kv.Key] = ((ArrayList)kv.Value).Cast<string>().ToArray();
    foreach (D s in (ArrayList)o["spots"]) { var at = ((ArrayList)s["at"]).Cast<object>().Select(Convert.ToDouble).ToArray();
      Spots.Add(new Spot { I = Spots.Count, Id = (string)s["id"], Name = (string)s["n"], Prep = (string)s["p"], Room = (string)s["r"], X = at[0], Y = at[1], Z = at[2], Clues = ((ArrayList)s["c"]).Cast<string>().ToArray() }); }
  }
  static bool Outside(Spot s) { return s.Room == "garden"; }
  bool InPlay(Spot s) { var a = (string)cfg["area"]; return a == "all" || (a == "house" ? !Outside(s) : !Outside(s) && s.Y < 1); }
  void To(Player p, D m) { if (p.C != null) p.C.Send(js.Serialize(m)); }
  void Everyone(D m) { var s = js.Serialize(m); foreach (var p in All) if (p.C != null) p.C.Send(s); }
  int Ms(object seconds) { return (int)(Convert.ToInt32(seconds) * 1000 / Speed); }
  int LeftMs { get { return Phase == "hide" || Phase == "seek" ? (int)Math.Max(0, until - Clock.Now) : 0; } }
  static string Clean(string s) { var b = new StringBuilder(); foreach (var c in s ?? "") if (!char.IsControl(c) && c != '<' && c != '>' && b.Length < 16) b.Append(c); return b.ToString().Trim(); }
  static string Str(D m, string k) { object v; return m.TryGetValue(k, out v) ? v as string : null; }
  static double Num(D m, string k) { object v; if (!m.TryGetValue(k, out v) || v == null || v is string) return 0; try { var d = Convert.ToDouble(v); return double.IsNaN(d) || double.IsInfinity(d) || Math.Abs(d) > 1000 ? 0 : d; } catch { return 0; } }

  // ---------- joining and leaving
  public bool Hello(Conn c, D m) {
    lock (L) {
      bool host = Str(m, "token") == Token; string key = Str(m, "key"); Player p = host ? All.FirstOrDefault(x => x.Host) : string.IsNullOrEmpty(key) ? null : All.FirstOrDefault(x => x.Key == key);
      if (p == null) {
        if (All.Count >= MaxPlayers) { c.Send("{\"t\":\"full\"}"); return false; }
        var name = Clean(Str(m, "name")); if (name == "") name = host ? "Host" : "Player"; var n = name; for (int i = 2; All.Any(x => x.Name.ToLower() == n.ToLower()); i++) n = name + " " + i;
        p = new Player { Id = nextId++, Key = Guid.NewGuid().ToString("N"), Name = n, Host = host, Role = host ? "watch" : "hider" }; All.Add(p);
      } else if (p.C != null && p.C != c) { p.C.P = null; p.C.Send("{\"t\":\"moved\"}"); var old = p.C; ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(300); old.Close(); }); }
      p.C = c; c.P = p; p.Gone = 0; p.Left = false; p.Ready = false;
      To(p, new D { { "t", "welcome" }, { "id", p.Id }, { "key", p.Key }, { "name", p.Name }, { "host", host } });
      if (Phase != "lobby") To(p, PhaseMsg(p)); if (p.In != null) To(p, new D { { "t", "hid" }, { "s", p.In.I } }); if (Phase == "end" && result != null) To(p, result);
      dirty = true; return true;
    }
  }
  public void Bye(Conn c) { lock (L) { var p = c.P; if (p == null || p.C != c) return; p.C = null; p.Gone = Clock.Now; p.Ready = false; dirty = true; } }

  D PhaseMsg(Player p) { return new D { { "t", "phase" }, { "p", Phase }, { "role", p.Now }, { "left", LeftMs }, { "cfg", cfg }, { "x", p.X }, { "y", p.Y }, { "z", p.Z }, { "w", p.W } }; }
  void Lobby() {
    dirty = false; lobbyAt = Clock.Now;
    var list = All.Select(p => new D { { "id", p.Id }, { "n", p.Name }, { "role", p.Role }, { "now", p.Now }, { "ready", p.Ready }, { "on", p.C != null }, { "host", p.Host }, { "found", p.FoundAt > 0 } }).ToArray();
    var s = js.Serialize(new D { { "t", "lobby" }, { "players", list }, { "cfg", cfg }, { "phase", Phase } }); foreach (var p in All) if (p.C != null) { p.C.Send(s); if (p.Host) To(p, new D { { "t", "addr" }, { "a", Addr } }); }
  }

  // ---------- messages from players
  public void Message(Conn c, string raw) {
    D m; try { m = js.Deserialize<D>(raw); } catch { return; } if (m == null) return; var t = Str(m, "t"); if (t == null) return;
    if (c.P == null) { if (t == "hello" && !Hello(c, m)) c.Close(); return; }
    lock (L) {
      var p = c.P; if (p == null) return;
      switch (t) {
        case "p": if (p.In == null) { p.X = Num(m, "x"); p.Y = Num(m, "y"); p.Z = Num(m, "z"); var r = Str(m, "r"); if (r != null && rooms.ContainsKey(r)) p.Room = r; } p.W = Num(m, "w"); p.T = Num(m, "p"); break;
        case "ready": p.Ready = true; dirty = true; break;
        case "ping": To(p, new D { { "t", "pong" } }); break;
        case "hide": Hide(p, Num(m, "s")); break;
        case "leave": if (p.In != null && p.Now == "hider") Leave(p); break;
        case "look": Look(p, Num(m, "s")); break;
        case "tag": Tag(p, (int)Num(m, "id")); break;
        default: if (p.Host) HostSays(p, t, m); break;
      }
    }
  }
  bool Playing { get { return Phase == "hide" || Phase == "seek"; } }
  Spot At(double i) { return i >= 0 && i < Spots.Count ? Spots[(int)i] : null; }
  static double Dist(Player p, double x, double y, double z) { return Math.Abs(p.Y - y) > 1.6 ? 99 : Math.Sqrt((p.X - x) * (p.X - x) + (p.Z - z) * (p.Z - z)); }
  void Hide(Player p, double i) {
    var s = At(i); if (!Playing || p.Now != "hider" || p.In != null || s == null || !InPlay(s) || Dist(p, s.X, s.Y, s.Z) > 3.2) return; long back;
    if (All.Any(o => o.In == s)) { To(p, new D { { "t", "no" }, { "why", "taken" }, { "s", s.I } }); return; }
    if (p.Rest.TryGetValue(s.I, out back) && back > Clock.Now) { To(p, new D { { "t", "no" }, { "why", "rest" }, { "s", s.I }, { "sec", (int)Math.Ceiling((back - Clock.Now) / 1000.0) } }); return; }
    p.In = s; p.InSince = Clock.Now; p.Room = s.Room; To(p, new D { { "t", "hid" }, { "s", s.I } }); Noise(p, s, "in");
  }
  void Leave(Player p) { var s = p.In; p.In = null; p.Rest[s.I] = Clock.Now + (long)(RestMs / Speed); To(p, new D { { "t", "out" } }); Noise(p, s, "out"); }
  // a door or lid can be heard by anyone near it
  void Noise(Player from, Spot s, string k) { foreach (var o in All) if (o != from && o.C != null && Dist(o, s.X, s.Y, s.Z) < 11 && !(Phase == "hide" && o.Now == "seeker")) To(o, new D { { "t", "noise" }, { "k", k }, { "x", s.X }, { "y", s.Y }, { "z", s.Z } }); }
  void Look(Player p, double i) {
    var s = At(i); if (Phase != "seek" || p.Now != "seeker" || s == null || Clock.Now < p.NextLook || Dist(p, s.X, s.Y, s.Z) > 3.2) return; p.NextLook = Clock.Now + 900;
    var h = All.FirstOrDefault(o => o.In == s && o.Now == "hider"); Noise(p, s, "in"); if (h == null) To(p, new D { { "t", "empty" }, { "s", s.I } }); else Found(h, p, s);
  }
  void Tag(Player p, int id) {
    var h = All.FirstOrDefault(o => o.Id == id); if (Phase != "seek" || p.Now != "seeker" || h == null || h.Now != "hider" || h.In != null || Dist(p, h.X, h.Y, h.Z) > 2.6) return; Found(h, p, null);
  }
  void Found(Player h, Player by, Spot s) {
    h.FoundAt = Clock.Now; h.FoundBy = by.Name; h.FoundIn = s != null ? s.Prep + " " + s.Name : null; h.In = null; h.Now = (string)cfg["after"] == "seek" ? "seeker" : "out";
    Everyone(new D { { "t", "found" }, { "id", h.Id }, { "n", h.Name }, { "by", by.Name }, { "byid", by.Id }, { "s", s != null ? s.I : -1 }, { "r", h.Room }, { "now", h.Now }, { "left", All.Count(o => o.Now == "hider") } }); dirty = true; Check();
  }

  // ---------- host controls
  void HostSays(Player me, string t, D m) {
    if (t == "role") { var o = All.FirstOrDefault(x => x.Id == (int)Num(m, "id")); var r = Str(m, "role"); if (o != null && (r == "hider" || r == "seeker" || r == "watch")) { o.Role = r; dirty = true; } }
    else if (t == "random") { var pool = All.Where(x => x.Role != "watch" && x.C != null).ToList(); int n = Math.Max(1, Math.Min((int)Num(m, "n"), pool.Count - 1)); if (pool.Count < 2) return;
      foreach (var o in pool) o.Role = "hider"; foreach (var o in pool.OrderBy(x => rnd.Next()).Take(n)) o.Role = "seeker"; dirty = true; }
    else if (t == "set") { var k = Str(m, "k"); object v; if (k != null && Allowed.ContainsKey(k) && m.TryGetValue("v", out v) && Allowed[k].Any(a => a.Equals(v)) && !Playing) { cfg[k] = v; dirty = true; } }
    else if (t == "kick") { var o = All.FirstOrDefault(x => x.Id == (int)Num(m, "id")); if (o != null && !o.Host) { All.Remove(o); if (o.C != null) { var cc = o.C; cc.P = null; cc.Send("{\"t\":\"kicked\"}"); ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(300); cc.Close(); }); } dirty = true; Check(); } }
    else if (t == "start" && !Playing) Start(me);
    else if (t == "stop" && Playing) End("stopped");
    else if (t == "lobby" && Phase == "end") { Phase = "lobby"; foreach (var p in All) p.Now = "watch"; Everyone(new D { { "t", "phase" }, { "p", "lobby" }, { "cfg", cfg } }); dirty = true; }
  }
  void Start(Player me) {
    var on = All.Where(p => p.C != null).ToList(); if (!on.Any(p => p.Role == "seeker") || !on.Any(p => p.Role == "hider")) { To(me, new D { { "t", "no" }, { "why", "roles" } }); return; }
    Phase = "hide"; until = Clock.Now + Ms(cfg["hide"]); clueLog.Clear(); result = null; lastClued = null; int h = 0, k = 0; foreach (var s in Spots) s.Used = 0;
    foreach (var p in All) {
      p.Now = p.C == null ? "watch" : p.Role; p.In = null; p.FoundAt = 0; p.FoundBy = p.FoundIn = null; p.Clued = 0; p.CluedAt = 0; p.Rest.Clear(); p.Left = false; p.NextLook = 0;
      if (p.Now == "hider") { p.X = -1.2 + (h % 5) * .95; p.Y = 0; p.Z = 2.2 + (h / 5 % 4) * .9; p.W = 0; p.Room = "foyer"; h++; }     // hiders start in the entrance hall
      else { p.X = .3 + (k % 3) * .75; p.Y = 0; p.Z = 14 + (k / 3) * .9; p.W = 0; p.Room = "garden"; k++; }                                // seekers wait outside the front door
    }
    foreach (var p in All) To(p, PhaseMsg(p)); dirty = true;
  }
  void Check() {
    if (!Playing) return; if (!All.Any(p => p.Now == "hider")) { End("seekers"); return; }
    if (!All.Any(p => p.Now == "seeker")) End("stopped");
  }
  void End(string winner) {
    Phase = "end";
    result = new D { { "t", "end" }, { "win", winner }, { "clues", clueLog.ToArray() }, { "hiders", All.Where(p => p.FoundAt > 0 || p.Now == "hider").OrderByDescending(p => p.FoundAt == 0 ? long.MaxValue : p.FoundAt).Select(p => new D {
      { "id", p.Id }, { "n", p.Name }, { "by", p.FoundBy }, { "how", p.FoundIn }, { "room", p.Room }, { "sec", p.FoundAt > 0 ? (int)((p.FoundAt - seekStart) * Speed / 1000) : -1 }, { "where", p.In != null ? p.In.Prep + " " + p.In.Name : null } }).ToArray() } };
    foreach (var p in All) { p.In = null; } Everyone(new D { { "t", "phase" }, { "p", "end" }, { "cfg", cfg } }); Everyone(result); dirty = true;
  }

  // ---------- clues: say where someone is, without naming the place
  void Clue() {
    var pool = All.Where(p => p.Now == "hider" && !p.Left).ToList(); if (pool.Count == 0) return;
    if (pool.Count > 1) pool.Remove(lastClued);
    var h = pool.OrderBy(p => p.Clued).ThenBy(p => rnd.Next()).First(); lastClued = h; h.Clued++; h.CluedAt = Clock.Now; string text, answer; var s = h.In;
    if (s != null && !(s.Used > 0 && rnd.Next(4) == 0)) { text = "Someone is hiding " + s.Clues[s.Used++ % s.Clues.Length] + "."; answer = s.Prep + " " + s.Name; }
    else { var r = rooms[h.Room]; var c = r[rnd.Next(r.Length)]; text = (s != null ? "Someone is hiding in " : "Someone is moving through ") + c + "."; answer = null; }
    clueLog.Add(new D { { "c", text }, { "a", answer }, { "r", h.Room } });
    foreach (var p in All) To(p, new D { { "t", "clue" }, { "c", text }, { "you", p == h } });
  }

  public void Tick() {
    lock (L) {
      long now = Clock.Now;
      foreach (var p in All.ToArray()) if (p.C == null) { long gone = now - p.Gone;
          if (!Playing && gone > 20000 && !p.Host) { All.Remove(p); dirty = true; }
          else if (Playing && gone > 30000 && !p.Left && (p.Now == "hider" || p.Now == "seeker")) { p.Left = true; p.Now = "watch"; p.In = null; dirty = true; Check(); } }
        else if (now - p.C.LastSeen > 60000) p.C.Close();
      if (Phase == "hide" && now >= until) { Phase = "seek"; seekStart = now; until = now + Ms(cfg["round"]); nextClue = now + Ms(cfg["clue"]); foreach (var p in All) To(p, new D { { "t", "seek" }, { "left", LeftMs } }); dirty = true; }
      else if (Phase == "seek") { if (now >= until) End("hiders"); else if (now >= nextClue) { Clue(); nextClue = now + Ms(cfg["clue"]); } }
      if (dirty || now - lobbyAt > 4000) Lobby();
      if (Playing) States();
    }
  }
  static readonly System.Globalization.CultureInfo Inv = System.Globalization.CultureInfo.InvariantCulture;
  static string N(double v) { return Math.Round(v, 2).ToString(Inv); }
  void States() {
    // seekers are never sent where a hidden player is, so it cannot be found by looking at the data
    string open = "", hidden = "";
    foreach (var p in All) { if (p.Left || (p.C == null && p.Now == "watch") || p.Now == "watch" || p.Now == "out") continue;
      var e = "[" + p.Id + "," + N(p.X) + "," + N(p.Y) + "," + N(p.Z) + "," + N(p.W) + "," + N(p.T) + "," + (p.Now == "seeker" ? 1 : 0) + "," + (p.In != null ? p.In.I : -1) + "],";
      if (p.In == null) open += e; else hidden += e; }
    string tail = "],\"left\":" + LeftMs + ",\"nc\":" + (Phase == "seek" ? Math.Max(0, nextClue - Clock.Now) : -1) + ",\"n\":" + All.Count(p => p.Now == "hider") + "}";
    string a = "{\"t\":\"s\",\"a\":[" + open.TrimEnd(',') + tail, all = "{\"t\":\"s\",\"a\":[" + (open + hidden).TrimEnd(',') + tail, none = "{\"t\":\"s\",\"a\":[" + tail;
    // how close the nearest seeker is, for the heartbeat of a hidden player, is worked out on their own device from this list
    foreach (var p in All) { if (p.C == null || p.C.Waiting > 6) continue; p.C.Send(Phase == "hide" && p.Now == "seeker" ? none : p.Host && p.Now == "watch" ? all : a); }
  }
}

// ------------------------------------------------------------------ web server
class Server {
  readonly Dictionary<string, WebFile> files = new Dictionary<string, WebFile>(); public Game G; TcpListener ls; public int Port; public readonly string Token; string dir;
  static readonly Dictionary<string, string> Types = new Dictionary<string, string> { { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".css", "text/css; charset=utf-8" }, { ".json", "application/json" }, { ".bin", "application/octet-stream" }, { ".png", "image/png" }, { ".svg", "image/svg+xml" } };
  static string TypeOf(string p) { string t; return Types.TryGetValue(Path.GetExtension(p).ToLower(), out t) ? t : "text/plain; charset=utf-8"; }
  public Server(string folder, string token) {
    dir = folder; if (token == null) { var b = new byte[12]; using (var r = RandomNumberGenerator.Create()) r.GetBytes(b); token = BitConverter.ToString(b).Replace("-", "").ToLower(); } Token = token;
    if (dir == null) using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("web.pack")) using (var r = new BinaryReader(s)) {
      var list = Encoding.UTF8.GetString(r.ReadBytes(r.ReadInt32())).Split('\n');
      foreach (var l in list) { var f = l.Split('|'); var d = r.ReadBytes(int.Parse(f[1])); files[f[0]] = Make(f[0], d, f[2] == "1"); } }
    else foreach (var p in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) files["/" + p.Substring(dir.Length).TrimStart('\\', '/').Replace('\\', '/')] = Make(p, File.ReadAllBytes(p), false);
    var sp = files["/spots.json"]; var data = sp.Data; if (sp.Gz) using (var z = new System.IO.Compression.GZipStream(new MemoryStream(data), System.IO.Compression.CompressionMode.Decompress)) { var o = new MemoryStream(); z.CopyTo(o); data = o.ToArray(); }
    G = new Game(Encoding.UTF8.GetString(data).TrimStart('\uFEFF')) { Token = Token };
  }
  static WebFile Make(string p, byte[] d, bool gz) { using (var h = SHA1.Create()) return new WebFile { Data = d, Gz = gz, Type = TypeOf(p), Tag = "\"" + BitConverter.ToString(h.ComputeHash(d), 0, 8).Replace("-", "") + "\"" }; }
  public void Start(IPAddress ip, int[] ports) {
    Exception last = null; foreach (var p in ports) try { ls = new TcpListener(ip, p); ls.ExclusiveAddressUse = true; ls.Start(64); Port = p; last = null; break; } catch (SocketException e) { last = e; }
    if (last != null) throw last;
    new Thread(() => { while (true) { TcpClient c; try { c = ls.AcceptTcpClient(); } catch { return; } var th = new Thread(() => Serve(c), 256 * 1024) { IsBackground = true }; th.Start(); } }) { IsBackground = true }.Start();
    new Thread(() => { long net = -9999; while (true) { try { if (Clock.Now - net > 4000) { net = Clock.Now; var a = Lan().Select(x => "http://" + x + (Port == 80 ? "" : ":" + Port)).ToArray(); lock (G.L) G.Addr = a; } G.Tick(); } catch (Exception e) { Trace.WriteLine(e); } Thread.Sleep(80); } }) { IsBackground = true }.Start();
  }
  // this computer's Wi-Fi or cable addresses, most likely one first
  public static List<string> Lan() {
    var l = new List<KeyValuePair<int, string>>();
    foreach (var n in NetworkInterface.GetAllNetworkInterfaces()) {
      if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback || n.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue; var ip = n.GetIPProperties(); var d = (n.Description + " " + n.Name).ToLower();
      int score = 0; if (ip.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any))) score += 10; if (n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211) score += 3; if (d.Contains("virtual") || d.Contains("vethernet") || d.Contains("vpn") || d.Contains("vmware") || d.Contains("wsl")) score -= 12; if (d.Contains("wi-fi direct")) score += 9;
      foreach (var u in ip.UnicastAddresses) if (u.Address.AddressFamily == AddressFamily.InterNetwork && !u.Address.ToString().StartsWith("169.254")) l.Add(new KeyValuePair<int, string>(score, u.Address.ToString()));
    }
    return l.Where(x => x.Key > -5).OrderByDescending(x => x.Key).Select(x => x.Value).Distinct().ToList();
  }
  void Serve(TcpClient c) {
    try { c.NoDelay = true; var s = c.GetStream(); s.ReadTimeout = 30000; var buf = new List<byte>();
      while (true) {
        buf.Clear(); int st = 0; while (st < 4) { int b = s.ReadByte(); if (b < 0) { c.Close(); return; } buf.Add((byte)b); st = b == (st % 2 == 0 ? 13 : 10) ? st + 1 : b == 13 ? 1 : 0; if (buf.Count > 16384) { c.Close(); return; } }
        var lines = Encoding.ASCII.GetString(buf.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None); var rq = lines[0].Split(' '); if (rq.Length < 3) { c.Close(); return; }
        var h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase); foreach (var l in lines.Skip(1)) { int i = l.IndexOf(':'); if (i > 0) h[l.Substring(0, i)] = l.Substring(i + 1).Trim(); }
        var path = rq[1].Split('?')[0]; string v;
        if (path == "/ws" && h.TryGetValue("Sec-WebSocket-Key", out v)) {
          // only pages served by this program may connect
          string og, ho; if (h.TryGetValue("Origin", out og) && h.TryGetValue("Host", out ho) && !og.Equals("http://" + ho, StringComparison.OrdinalIgnoreCase)) { Reply(s, "403 Forbidden", "text/plain", new byte[0], null, false, false); c.Close(); return; }
          string acc; using (var sha = SHA1.Create()) acc = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(v + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
          var r = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acc + "\r\n\r\n"); s.Write(r, 0, r.Length); s.ReadTimeout = Timeout.Infinite;
          var conn = new Conn(c, s); try { string m; while ((m = conn.Read()) != null) G.Message(conn, m); } catch { } G.Bye(conn); conn.Close(); return;
        }
        if (rq[0] != "GET" && rq[0] != "HEAD") { Reply(s, "405 Method Not Allowed", "text/plain", new byte[0], null, false, false); c.Close(); return; }
        if (path == "/") path = "/index.html"; WebFile f; string tag;
        if (!files.TryGetValue(Uri.UnescapeDataString(path), out f)) Reply(s, "404 Not Found", "text/plain", Encoding.ASCII.GetBytes("Not found"), null, false, rq[0] == "HEAD");
        else if (h.TryGetValue("If-None-Match", out tag) && tag.Contains(f.Tag)) Reply(s, "304 Not Modified", f.Type, new byte[0], f.Tag, false, true);
        else Reply(s, "200 OK", f.Type, f.Data, f.Tag, f.Gz, rq[0] == "HEAD");
        if (h.TryGetValue("Connection", out v) && v.ToLower().Contains("close")) { c.Close(); return; }
      } } catch { try { c.Close(); } catch { } }
  }
  static void Reply(Stream s, string status, string type, byte[] d, string tag, bool gz, bool headOnly) {
    var h = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\n" + (status.StartsWith("304") ? "" : "Content-Length: " + d.Length + "\r\n") + "Cache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n" + (tag != null ? "ETag: " + tag + "\r\n" : "") + (gz ? "Content-Encoding: gzip\r\n" : "") + "\r\n";
    var b = Encoding.ASCII.GetBytes(h); s.Write(b, 0, b.Length); if (!headOnly) s.Write(d, 0, d.Length);
  }
}

// ------------------------------------------------------------------ the small window on the host computer
class HostWindow : Form {
  readonly Server sv; readonly Label addr = new Label(), count = new Label();
  public HostWindow(Server s) {
    sv = s; Text = "Hide and Seek Mansion"; Font = new Font("Segoe UI", 10.5f); BackColor = Color.FromArgb(24, 25, 28); ForeColor = Color.FromArgb(244, 242, 238); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi; AutoScaleDimensions = new SizeF(96, 96); ClientSize = new Size(520, 330);
    try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
    Add(new Label { Text = "The game is running", Font = new Font("Segoe UI Light", 21f), Location = new Point(24, 18), AutoSize = true });
    Add(new Label { Text = "On each tablet or laptop, join the same Wi-Fi and open this address:", Location = new Point(27, 68), AutoSize = true });
    addr.Font = new Font("Segoe UI Semibold", 19f); addr.ForeColor = Color.FromArgb(255, 196, 110); addr.Location = new Point(24, 94); addr.Size = new Size(470, 42); Add(addr);
    count.Location = new Point(27, 142); count.Size = new Size(460, 24); Add(count);
    var go = Btn("Open host screen", 27, true); go.Click += (o, e) => Open(sv); var stop = Btn("Stop the game", 215, false); stop.Click += (o, e) => Close();
    Add(new Label { Text = "If Windows asks about the firewall, choose Allow. If tablets still cannot join, the Wi-Fi may stop devices from seeing each other. This computer's mobile hotspot usually works instead.", Location = new Point(27, 238), Size = new Size(466, 72), ForeColor = Color.FromArgb(190, 188, 184) });
    var t = new System.Windows.Forms.Timer { Interval = 700 }; t.Tick += (o, e) => Show2(); t.Start(); Show2();
    FormClosing += (o, e) => { int n; lock (sv.G.L) n = sv.G.All.Count(p => p.C != null && !p.Host); if (n > 0 && e.CloseReason == CloseReason.UserClosing && MessageBox.Show(this, "This will end the game for everyone. Stop now?", Text, MessageBoxButtons.YesNo) != DialogResult.Yes) e.Cancel = true; };
  }
  void Add(Control c) { Controls.Add(c); }
  Button Btn(string t, int x, bool main) { var b = new Button { Text = t, Location = new Point(x, 180), Size = new Size(176, 42), FlatStyle = FlatStyle.Flat, BackColor = main ? Color.FromArgb(244, 242, 238) : BackColor, ForeColor = main ? Color.FromArgb(24, 25, 28) : ForeColor }; b.FlatAppearance.BorderColor = Color.FromArgb(120, 120, 120); Add(b); return b; }
  void Show2() { int n; string a; lock (sv.G.L) { n = sv.G.All.Count(p => p.C != null && !p.Host); a = sv.G.Addr.FirstOrDefault(); } addr.Text = a ?? "No Wi-Fi found"; count.Text = n == 0 ? "No players have joined yet." : n == 1 ? "1 player has joined." : n + " players have joined."; }
  public static void Open(Server s) { try { Process.Start("http://127.0.0.1" + (s.Port == 80 ? "" : ":" + s.Port) + "/#host=" + s.Token); } catch { } }
}

static class Program {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  // options for testing: --headless  --port 8123  --bind 127.0.0.1  --dir web  --token abc  --speed 10
  [STAThread] static int Main(string[] a) {
    Func<string, string> opt = k => { int i = Array.IndexOf(a, k); return i >= 0 && i + 1 < a.Length ? a[i + 1] : null; }; bool headless = a.Contains("--headless");
    bool first = true; using (var one = headless ? null : new Mutex(true, "HideAndSeekMansion", out first)) try {
      if (!first) { MessageBox.Show("The game is already running. Look for its window on the taskbar.", "Hide and Seek Mansion"); return 0; }
      var dir = opt("--dir"); var sv = new Server(dir == null ? null : Path.GetFullPath(dir), opt("--token")); if (opt("--speed") != null) sv.G.Speed = double.Parse(opt("--speed"), System.Globalization.CultureInfo.InvariantCulture);
      sv.Start(opt("--bind") == null ? IPAddress.Any : IPAddress.Parse(opt("--bind")), opt("--port") != null ? new[] { int.Parse(opt("--port")) } : new[] { 80, 8080, 8081, 8088, 8888 });
      if (headless) { Thread.Sleep(Timeout.Infinite); return 0; }
      SetProcessDPIAware(); Application.EnableVisualStyles(); HostWindow.Open(sv); Application.Run(new HostWindow(sv)); return 0;
    } catch (Exception e) { if (headless) throw; MessageBox.Show("The game could not start.\n\n" + e.Message, "Hide and Seek Mansion"); return 1; }
  }
}
