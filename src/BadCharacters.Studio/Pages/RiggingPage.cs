using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using BadCharacters.Studio.Controls;
using BadCharacters.Studio.Core;

namespace BadCharacters.Studio.Pages;

/// <summary>
/// Rigging: your own .glb gets the Studio's skeleton, skin weights and every animation. Markers are
/// placed in the viewport (web/src/markers.ts); this page holds the settings and exact positions.
/// </summary>
public sealed class RiggingPage(StudioContext ctx, RiggingPage.Actions act) : StudioPage(ctx)
{
    /// <summary>What the window does for this page (files and playback).</summary>
    public sealed record Actions(
        Action ChooseModel, Action OpenRig, Action SaveRig, Action Export,
        Action Preview, Action Place, Func<string?> LastModel, Action ContinueLast, Action<Func<Task>> Run);

    private sealed record Facing(int Yaw, string Label)
    {
        public override string ToString() => Label;
    }

    private readonly StackPanel _empty = new();
    private readonly StackPanel _loaded = new();
    private RigSession Rig => Ctx.Rig;

    public override void Build()
    {
        H1("Rigging");
        var error = Text("", Body);
        error.Foreground = Res<Brush>("Danger");
        OnSync(() =>
        {
            error.Text = Rig.Error ?? "";
            error.Visibility = Rig.Error is null ? Visibility.Collapsed : Visibility.Visible;
        });
        Add(_empty);
        Add(_loaded);
        BuildEmpty();
        BuildModel();
        BuildMarkers();
        BuildFit();
        BuildFinish();
        OnSync(() =>
        {
            _empty.Visibility = Rig.Loaded ? Visibility.Collapsed : Visibility.Visible;
            _loaded.Visibility = Rig.Loaded ? Visibility.Visible : Visibility.Collapsed;
            _loaded.IsEnabled = !Rig.Loading;
        });
    }

    private void BuildEmpty()
    {
        var p = new StackPanel();
        Text("Give your own character our skeleton and all the animations.", p);
        Text("Use a .glb standing in an A-pose or T-pose, as one or more meshes. Your materials, textures and shape keys stay as they are.", p, dim: true);
        var row = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
        Btn("Choose a model…", act.ChooseModel, "A .glb from Blender or anywhere else", row, primary: true);
        Btn("Open a saved rig…", act.OpenRig, "A .badrig.json: the model with your markers and settings", row);
        p.Children.Add(row);
        var last = Btn("", act.ContinueLast, "Where you left off last time", row);
        OnSync(() =>
        {
            var name = act.LastModel();
            last.Content = $"Continue with {name}";
            last.Visibility = name is null ? Visibility.Collapsed : Visibility.Visible;
        });
        Text("You can also drop a .glb on the viewport.", p, dim: true);
        Card(p, _empty);
    }

    private void BuildModel()
    {
        H2("Model", _loaded);
        var p = new StackPanel();
        var name = new TextBlock { FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis };
        p.Children.Add(name);
        var info = Text("", p, dim: true);
        var warn = Text("", p);
        warn.Foreground = Res<Brush>("Logo");
        OnSync(() =>
        {
            name.Text = System.IO.Path.GetFileName(Rig.ModelPath);
            name.ToolTip = Rig.ModelPath;
            info.Text = $"{Rig.Triangles:N0} triangles · {Rig.Parts} mesh part{(Rig.Parts == 1 ? "" : "s")} · {Rig.SourceHeight:0.###} tall in the file's units";
            warn.Text = string.Join("\n", Rig.Warnings.Select(w => "Note: " + w));
            warn.Visibility = Rig.Warnings.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        });

        // a new height reloads the model, so wait until the value settles
        var height = new ValueField("Height") { Min = 0.3, Max = 2.5, Step = 0.01, Unit = " m", Decimals = 2, Default = () => Rig.SourceHeight is > 0.3 and < 3.5 ? Rig.SourceHeight : 1.8 };
        var settle = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(350) };
        settle.Tick += (_, _) => { settle.Stop(); act.Run(() => Rig.SetHeight(height.Value)); };
        height.ValueChanged += _ => { settle.Stop(); settle.Start(); };
        OnSync(() => { if (!settle.IsEnabled) height.Value = Rig.Height; });
        p.Children.Add(height);

        Facing[] facings = [new(0, "Already faces front (+Z)"), new(180, "Faces away (turn 180°)"), new(90, "Faces right (turn 90°)"), new(270, "Faces left (turn 270°)")];
        var facing = new ComboBox { ItemsSource = facings, ToolTip = "Changing this places the markers again" };
        bool syncing = false;
        facing.SelectionChanged += (_, _) => { if (!syncing && facing.SelectedItem is Facing f) act.Run(() => Rig.SetYaw(f.Yaw)); };
        OnSync(() => { syncing = true; facing.SelectedItem = facings.FirstOrDefault(f => f.Yaw == Rig.Yaw); syncing = false; });
        p.Children.Add(Row("Facing", facing));

        var row = new WrapPanel { Margin = new Thickness(0, 4, 0, 0) };
        Btn("Reload file", () => act.Run(Rig.Reload), "Read the model again after changing it in Blender. Your markers stay.", row);
        Btn("Other model…", act.ChooseModel, "Rig a different .glb", row);
        Btn("Open rig…", act.OpenRig, "Open a saved .badrig.json", row);
        p.Children.Add(row);
        Card(p, _loaded);
    }

    private void BuildMarkers()
    {
        H2("Markers", _loaded);
        var p = new StackPanel();
        var hint = Text("", p, dim: true);
        OnSync(() => hint.Text = Rig.Placing
            ? "Drag the balls onto the joints: yellow = centre, pink = left side, blue = right side. The model's left is on your right. Arrow keys nudge the selected one (Shift fine, Ctrl coarse)."
            : "Playing the rigged model. Go back to the markers to move a joint.");

        var row = new WrapPanel { Margin = new Thickness(0, 2, 0, 4) };
        var preview = Btn("▶ Rig & preview", act.Preview, "Skin the model and play an animation", row, primary: true);
        var place = Btn("Back to markers", act.Place, "Show the joint markers again", row, primary: true);
        Btn("Auto-place", () => act.Run(Rig.AutoPlace), "Guess all the markers again (you can undo it)", row);
        p.Children.Add(row);
        OnSync(() =>
        {
            preview.Visibility = Rig.Placing ? Visibility.Visible : Visibility.Collapsed;
            place.Visibility = Rig.Placing ? Visibility.Collapsed : Visibility.Visible;
        });

        Toggle("Mirror: move both sides together", () => Rig.Mirror, Rig.SetMirror, p);

        var exact = new StackPanel();
        p.Children.Add(exact);
        var list = Catalog.RigMarkers;
        var pick = new ComboBox { ItemsSource = list };
        bool syncing = false;
        pick.SelectionChanged += (_, _) => { if (!syncing && pick.SelectedItem is Named n) Rig.Select(n.Id); };
        exact.Children.Add(Row("Selected", pick));

        // exact position in centimetres; the page applies mirroring and answers with all markers
        var fields = new ValueField[3];
        var edited = (Field: -1, At: DateTime.MinValue);
        string[] labels = ["Left / right", "Height", "Back / front"];
        for (int i = 0; i < 3; i++)
        {
            int axis = i;
            var f = fields[i] = new ValueField(labels[i]) { Step = 0.1, Unit = " cm", Decimals = 1, ShowSign = i != 1 };
            f.ValueChanged += v =>
            {
                edited = (axis, DateTime.UtcNow);
                var pos = Rig.Position(Rig.Selected);
                pos[axis] = v / 100;
                Ctx.Bridge.RigMove(Rig.Selected, pos);
            };
            exact.Children.Add(f);
        }
        OnSync(() =>
        {
            exact.Visibility = Rig.Placing ? Visibility.Visible : Visibility.Collapsed;
            syncing = true;
            pick.SelectedItem = list.FirstOrDefault(m => m.Id == Rig.Selected);
            syncing = false;
            var pos = Rig.Position(Rig.Selected);
            double h = Rig.Height * 100;
            (double Min, double Max)[] range = [(-h / 2, h / 2), (0, h), (-h / 4, h / 4)];
            for (int i = 0; i < 3; i++)
            {
                (fields[i].Min, fields[i].Max) = range[i];
                // the field being scrubbed already shows the newest value; an answer still on its way is older
                if (edited.Field != i || DateTime.UtcNow - edited.At > TimeSpan.FromMilliseconds(300)) fields[i].Value = pos[i] * 100;
            }
            // centre markers stay on the centre line while mirroring
            fields[0].IsEnabled = !Rig.Mirror || Rig.Selected.EndsWith(".L") || Rig.Selected.EndsWith(".R");
        });
        Card(p, _loaded);
    }

    private void BuildFit()
    {
        H2("How the animations fit", _loaded);
        var p = new StackPanel();
        var stance = new ValueField("Stance") { Min = 0, Max = 1.5, Step = 0.05, Decimals = 2, Default = () => 1, ToolTip = "How much of the legs' sideways angle the animations keep. 1 = as modelled, 0 = feet under the hips. Any value works." };
        stance.ValueChanged += v => Rig.SetOptions(stance: v);
        OnSync(() => stance.Value = Rig.Stance);
        p.Children.Add(stance);
        Text("1 = legs as you modelled them, 0 = feet under the hips.", p, dim: true);
        Toggle("Match the palms to the animations' hands", () => Rig.Palms, on => Rig.SetOptions(palms: on), p);
        Toggle("Plant the feet in standing animations", () => Rig.PlantFeet, on => Rig.SetOptions(plantFeet: on), p);

        // fingers: each gets bones, and its tip becomes a marker to place
        string[] fingerChoices = ["No finger bones", "1 finger + thumb", "2 fingers + thumb", "3 fingers + thumb", "4 fingers + thumb"];
        var fingers = new ComboBox { ItemsSource = fingerChoices, ToolTip = "Finger bones for your model's hands. Their tips appear as markers: put each on its fingertip. Unity, Godot and Unreal map the finger bones on their own." };
        bool syncingFingers = false;
        fingers.SelectionChanged += (_, _) => { if (!syncingFingers && fingers.SelectedIndex >= 0) Rig.SetOptions(fingers: fingers.SelectedIndex); };
        OnSync(() => { syncingFingers = true; fingers.SelectedIndex = Math.Clamp(Rig.Fingers, 0, 4); syncingFingers = false; });
        p.Children.Add(Row("Fingers", fingers));
        Text("With fingers, the hands grip, make fists, point and wave in every animation.", p, dim: true);
        Card(p, _loaded);
    }

    private void BuildFinish()
    {
        H2("Finish", _loaded);
        var p = new StackPanel();
        Text("Browse every animation on your model on the Animations page. The ticks there choose what goes into the export.", p, dim: true);
        var row = new WrapPanel { Margin = new Thickness(0, 4, 0, 0) };
        Btn("⬆ Export GLB…", act.Export, "Your model, skinned and animated", row, primary: true);
        Btn("💾 Save rig…", act.SaveRig, "Markers and settings as a .badrig.json, to carry on later", row);
        p.Children.Add(row);
        Card(p, _loaded);
    }

    // ─────────────────────────────────────────────────────────── helpers ──
    private static TextBlock Text(string text, Panel to, bool dim = false)
    {
        var t = new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 6) };
        if (dim) t.Foreground = Res<Brush>("Dim");
        to.Children.Add(t);
        return t;
    }

    private void Toggle(string label, Func<bool> get, Action<bool> set, Panel to)
    {
        var c = new CheckBox { Content = label };
        c.Click += (_, _) => set(c.IsChecked == true);
        OnSync(() => c.IsChecked = get());
        to.Children.Add(c);
    }
}
