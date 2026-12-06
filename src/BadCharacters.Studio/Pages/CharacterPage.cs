using System.Text.Json.Nodes;
using System.Windows.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>Who the character is: preset, name, seed, style, race, theme, face.</summary>
public sealed class CharacterPage(StudioContext ctx) : StudioPage(ctx)
{
    public override void Build()
    {
        H1("Character");

        H2("Presets");
        Chips(Catalog.Presets.Select(p => (p.Id, p.Label, p.Blurb)), () => null, id => _ = Ctx.ApplyOp(new { kind = "preset", preset = id }, frame: true));

        H2("Identity");
        var name = new TextBox();
        name.LostKeyboardFocus += (_, _) => { if (name.Text.Length > 0 && name.Text != Doc.Name) Doc.Set("name", JsonValue.Create(name.Text), name); };
        name.KeyDown += (_, e) => { if (e.Key == System.Windows.Input.Key.Enter) Doc.Set("name", JsonValue.Create(name.Text), name); };
        OnSync(() => { if (!name.IsKeyboardFocused) name.Text = Doc.Name; });
        Add(Row("Name", name));

        var seedRow = new DockPanel();
        var dice = new Button { Content = "🎲", Padding = new System.Windows.Thickness(8, 2, 8, 2), Margin = new System.Windows.Thickness(6, 0, 0, 0), ToolTip = "New random character with this style, theme and race" };
        DockPanel.SetDock(dice, Dock.Right);
        var seed = new TextBox();
        seedRow.Children.Add(dice);
        seedRow.Children.Add(seed);
        void Reseed(int s) => _ = Ctx.ApplyOp(new { kind = "random", seed = s, style = Doc.GetString("style"), theme = Doc.GetString("theme"), race = Doc.GetString("body.race") ?? "human" }, frame: true);
        seed.KeyDown += (_, e) => { if (e.Key == System.Windows.Input.Key.Enter && int.TryParse(seed.Text, out var s)) Reseed(s); };
        dice.Click += (_, _) => Reseed(Random.Shared.Next(1, 1_000_000));
        OnSync(() => { if (!seed.IsKeyboardFocused) seed.Text = ((int)Doc.GetNumber("seed")).ToString(); });
        Add(Row("Seed", seedRow));

        Combo("Theme", Catalog.Themes, t => t.Id, "theme",
            onPick: id => _ = Ctx.ApplyOp(new { kind = "theme", recipe = Doc.Clone(), theme = id }));

        var rerolls = new WrapPanel { Margin = new System.Windows.Thickness(118, 2, 0, 0) };
        foreach (var part in new[] { "body", "face", "outfit" })
            Btn($"🎲 {Pretty(part)}", () => _ = Ctx.ApplyOp(new { kind = "reroll", recipe = Doc.Clone(), part, seed = Random.Shared.Next(1, 1_000_000) }, frame: part == "body"),
                $"Reroll just the {part}", rerolls);
        Add(rerolls);

        H2("Style");
        Chips(Catalog.Styles.Select(s => (s.Id, s.Label, s.Blurb)), () => Doc.GetString("style"),
            id => _ = Ctx.ApplyOp(new { kind = "style", recipe = Doc.Clone(), style = id }, frame: true));
        Blurb(() => Catalog.Styles.FirstOrDefault(s => s.Id == Doc.GetString("style"))?.Blurb ?? "");

        H2("Race");
        Chips(Catalog.Races.Select(r => (r.Id, r.Label, r.Blurb)), () => Doc.GetString("body.race") ?? "human",
            id => _ = Ctx.ApplyOp(new { kind = "race", recipe = Doc.Clone(), race = id }, frame: true));
        Blurb(() => Catalog.Races.FirstOrDefault(r => r.Id == (Doc.GetString("body.race") ?? "human"))?.Blurb ?? "");

        H2("Face");
        Combo("Eyes", Catalog.Eyes, e => e, "face.eyes");
        Color("Iris", "face.iris");
        Combo("Mouth", Catalog.Mouths, m => m, "face.mouth");
        Combo("Brows", Catalog.Brows, b => b, "face.brows");
        Color("Brow colour", "face.browColor");
        var checks = new WrapPanel();
        foreach (var (key, label) in new[] { ("nose", "Nose"), ("ears", "Ears"), ("blush", "Blush"), ("scars", "Scars & grime") })
        {
            var c = Check(label, $"face.{key}", to: checks);
            c.Margin = new System.Windows.Thickness(0, 3, 16, 3);
        }
        Add(checks);
    }
}
