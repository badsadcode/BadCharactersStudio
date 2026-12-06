using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace BadCharacters.Studio.Core;

/// <summary>
/// Talks to the web page in the viewport (web/src/viewport.ts), which runs the BadCharacters core.
/// The message format is described in web/src/protocol.ts; keep the two in step.
/// </summary>
public sealed class CoreBridge
{
    private const string Host = "studio.badcharacters";
    private readonly WebView2 _view;
    private readonly Dictionary<int, TaskCompletionSource<JsonObject>> _pending = [];
    private int _nextId;

    public event Action<Catalog>? Ready;
    public event Action? Building;
    public event Action<BuildStats, string[], string>? Built;
    public event Action<double, double, bool>? Time;
    public event Action<string>? Error;

    public bool IsReady { get; private set; }

    public CoreBridge(WebView2 view) => _view = view;

    public async Task StartAsync()
    {
        var webDir = Path.Combine(AppContext.BaseDirectory, "web");
        if (!File.Exists(Path.Combine(webDir, "index.html")))
            throw new FileNotFoundException($"The viewport files are missing ({webDir}). Build the web folder: npm run build in web/.");

        var dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BadCharactersStudio", "WebView2");
        var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
        await _view.EnsureCoreWebView2Async(env);
        var core = _view.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping(Host, webDir, CoreWebView2HostResourceAccessKind.Allow);
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
#if !DEBUG
        core.Settings.AreDevToolsEnabled = false;
#endif
        core.WebMessageReceived += OnMessage;
        core.Navigate($"https://{Host}/index.html");
    }

    public void OpenDevTools() => _view.CoreWebView2?.OpenDevToolsWindow();

    // ─────────────────────────────────────────────────────────── sending ──
    public void Send(object message)
    {
        if (_view.CoreWebView2 is null) return;
        _view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    public void ShowRecipe(JsonObject recipe, bool frame) => Send(new { type = "recipe", recipe, frame });
    public void Play(string clip) => Send(new { type = "play", clip });
    public void Playback(bool? playing = null, double? speed = null, double? time = null) => Send(new { type = "playback", playing, speed, time });
    public void View(string? shading = null, bool? bones = null, bool? sockets = null, bool? grid = null) => Send(new { type = "view", shading, bones, sockets, grid });
    public void Frame() => Send(new { type = "frame" });

    /// <summary>Ask the core to do something with a recipe (see RecipeOp in protocol.ts).</summary>
    public Task<JsonObject> Op(object op) => Request(id => new { type = "op", id, op });

    /// <summary>Full GLB export from the real recipe. Returns the file bytes.</summary>
    public async Task<byte[]> ExportGlb(JsonObject recipe)
    {
        var reply = await Request(id => new { type = "export", id, recipe });
        if (reply["error"] is JsonNode err) throw new InvalidOperationException(err.ToString());
        return Convert.FromBase64String(reply["glb"]!.GetValue<string>());
    }

    private Task<JsonObject> Request(Func<int, object> make)
    {
        var id = ++_nextId;
        var tcs = new TaskCompletionSource<JsonObject>();
        _pending[id] = tcs;
        Send(make(id));
        return tcs.Task;
    }

    // ───────────────────────────────────────────────────────── receiving ──
    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var msg = JsonNode.Parse(e.WebMessageAsJson)?.AsObject();
        if (msg is null) return;
        switch (msg["type"]?.GetValue<string>())
        {
            case "ready":
                var catalog = msg["catalog"].Deserialize<Catalog>(Catalog.Json)!;
                foreach (var c in catalog.ClipCategories) c.Match = new System.Text.RegularExpressions.Regex(c.Pattern);
                IsReady = true;
                Ready?.Invoke(catalog);
                break;
            case "building":
                Building?.Invoke();
                break;
            case "built":
                Built?.Invoke(
                    msg["stats"].Deserialize<BuildStats>(Catalog.Json)!,
                    msg["clips"]!.AsArray().Select(n => n!.GetValue<string>()).ToArray(),
                    msg["clip"]?.GetValue<string>() ?? "");
                break;
            case "time":
                Time?.Invoke(msg["time"]!.GetValue<double>(), msg["duration"]!.GetValue<double>(), msg["playing"]!.GetValue<bool>());
                break;
            case "error":
                Error?.Invoke(msg["message"]?.GetValue<string>() ?? "Unknown error");
                break;
            case "reply":
                var id = msg["id"]!.GetValue<int>();
                if (_pending.Remove(id, out var tcs)) tcs.SetResult(msg);
                break;
        }
    }
}
