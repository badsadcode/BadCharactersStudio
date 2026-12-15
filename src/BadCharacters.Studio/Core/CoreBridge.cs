using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Windows.Input;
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
    /// <summary>
    /// Where the page fetches the model being rigged: answered by <see cref="OnModelRequested"/> with that one
    /// file. (A folder mapped to a host name after the page has loaded isn't reachable from it.)
    /// </summary>
    private const string ModelUrl = "https://model.badcharacters/";
    private string? _modelPath;
    private readonly WebView2 _view;
    private readonly Dictionary<int, TaskCompletionSource<JsonObject>> _pending = [];
    private int _nextId;

    public event Action<Catalog>? Ready;
    public event Action? Building;
    /// <summary>Stats, clip names, the clip playing, and whether it is the imported model (or the generated character).</summary>
    public event Action<BuildStats, string[], string, bool>? Built;
    public event Action<JsonObject, bool>? RigMarkers;
    public event Action<string>? RigSelected;
    /// <summary>A shortcut pressed while the viewport had the focus: key, Ctrl, Shift.</summary>
    public event Action<Key, bool, bool>? Shortcut;
    public event Action<string>? FileDropped;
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
        core.AddWebResourceRequestedFilter(ModelUrl + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnModelRequested;
        core.Navigate($"https://{Host}/index.html");
    }

    private void OnModelRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (!e.Request.Uri.StartsWith(ModelUrl, StringComparison.Ordinal)) return;
        var headers = $"Access-Control-Allow-Origin: https://{Host}\r\nContent-Type: model/gltf-binary\r\nCache-Control: no-store";
        var env = _view.CoreWebView2.Environment;
        try
        {
            // a copy in memory: Blender can write the file again while we read this one
            var bytes = File.ReadAllBytes(_modelPath ?? throw new FileNotFoundException());
            e.Response = env.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK", headers);
        }
        catch (Exception)
        {
            e.Response = env.CreateWebResourceResponse(null, 404, "Not found", headers);
        }
    }

    public void OpenDevTools() => _view.CoreWebView2?.OpenDevToolsWindow();

    // ─────────────────────────────────────────────────────────── sending ──
    private static readonly JsonSerializerOptions SendOptions = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    /// <summary>Unset (null) values are left out: to the page, missing means "leave it as it is".</summary>
    public void Send(object message)
    {
        if (_view.CoreWebView2 is null) return;
        _view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message, SendOptions));
    }

    public void ShowRecipe(JsonObject recipe, bool frame) => Send(new { type = "recipe", recipe, frame });
    public void Play(string clip) => Send(new { type = "play", clip });
    public void Playback(bool? playing = null, double? speed = null, double? time = null) => Send(new { type = "playback", playing, speed, time });
    public void View(string? shading = null, bool? bones = null, bool? sockets = null, bool? grid = null) => Send(new { type = "view", shading, bones, sockets, grid });
    public void Frame() => Send(new { type = "frame" });
    /// <summary>"3d", "front", "side" or "split" (front and side).</summary>
    public void Camera(string mode) => Send(new { type = "camera", mode });
    /// <summary>What the viewport shows: the imported model, or the generated character.</summary>
    public void Subject(bool model) => Send(new { type = "subject", subject = model ? "model" : "character" });

    // ── your own models: see RigSession ──
    public Task<JsonObject> RigLoad(string path, double? height, int yaw, JsonObject? markers, double? markersHeight, object options, bool placing)
    {
        path = Path.GetFullPath(path);
        _modelPath = path;
        var url = $"{ModelUrl}model.glb?v={File.GetLastWriteTimeUtc(path).Ticks}";
        return RequestOk(id => new { type = "rigLoad", id, url, name = Path.GetFileNameWithoutExtension(path), height, yaw, markers, markersHeight, options, placing });
    }
    public void RigSet(JsonObject? markers = null, object? options = null, bool? placing = null, bool? mirror = null, string? selected = null) =>
        Send(new { type = "rigSet", markers, options, placing, mirror, selected });
    public void RigMove(string marker, double[] p) => Send(new { type = "rigMove", marker, x = p[0], y = p[1], z = p[2] });
    public Task<JsonObject> RigAuto() => RequestOk(id => new { type = "rigAuto", id });
    public async Task<byte[]> RigExport(IEnumerable<string>? clips)
    {
        var reply = await RequestOk(id => new { type = "rigExport", id, clips });
        return Convert.FromBase64String(reply["glb"]!.GetValue<string>());
    }

    /// <summary>Ask the core to do something with a recipe (see RecipeOp in protocol.ts).</summary>
    public Task<JsonObject> Op(object op) => Request(id => new { type = "op", id, op });

    /// <summary>Full GLB export from the real recipe. Returns the file bytes.</summary>
    public async Task<byte[]> ExportGlb(JsonObject recipe)
    {
        var reply = await RequestOk(id => new { type = "export", id, recipe });
        return Convert.FromBase64String(reply["glb"]!.GetValue<string>());
    }

    /// <summary>A request whose failure is an exception.</summary>
    private async Task<JsonObject> RequestOk(Func<int, object> make)
    {
        var reply = await Request(make);
        return reply["error"] is JsonNode err ? throw new InvalidOperationException(err.ToString()) : reply;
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
                    msg["clip"]?.GetValue<string>() ?? "",
                    msg["subject"]?.GetValue<string>() == "model");
                break;
            case "time":
                Time?.Invoke(msg["time"]!.GetValue<double>(), msg["duration"]!.GetValue<double>(), msg["playing"]!.GetValue<bool>());
                break;
            case "rigMarkers":
                RigMarkers?.Invoke(msg["markers"]!.AsObject(), msg["done"]!.GetValue<bool>());
                break;
            case "rigSelected":
                RigSelected?.Invoke(msg["marker"]!.GetValue<string>());
                break;
            case "key":
                // "KeyZ" → Key.Z, "Space" → Key.Space
                var name = msg["key"]!.GetValue<string>();
                if (Enum.TryParse<Key>(name.StartsWith("Key") ? name[3..] : name, out var key))
                    Shortcut?.Invoke(key, msg["ctrl"]!.GetValue<bool>(), msg["shift"]!.GetValue<bool>());
                break;
            case "drop":
                if (e.AdditionalObjects.OfType<CoreWebView2File>().FirstOrDefault() is { Path.Length: > 0 } file) FileDropped?.Invoke(file.Path);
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
