using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using BadCharacters.Studio.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>Body & Shape: the main body values, skin, and the 42 fine shape sliders.</summary>
public sealed class BodyPage(StudioContext ctx) : StudioPage(ctx)
{
    public override void Build()
    {
        H1("Body & Shape");
        Note("Ranges are suggestions. Drag past the end or type any value; orange means off the map. Shift = fine, Ctrl = coarse.");

        H2("Body");
        Number("Height", "body.height", 0.6, 2.4, 0.01, " m", fallback: 1.75);
        Number("Build ♂ … ♀", "body.gender", 0, 1);
        Number("Muscle", "body.muscle", 0, 1);
        Number("Fat", "body.fat", 0, 1);
        Number("Head size", "body.headScale", 0.75, 1.35, fallback: 1);
        Number("Leg length", "body.legLength", -1, 1, sign: true);
        Number("Roundness", "body.roundness", 0, 1);

        H2("Hands");
        // the number of fingers besides the thumb; any of them adds finger bones to the rig
        (int Fingers, string Label, string Tip)[] hands =
        [
            (0, "Mitten", "One block with a thumb: the 25-bone rig, as always"),
            (1, "Mitten that bends", "Still a mitten, with joints, so it can grip and make a fist (35 bones)"),
            (2, "2 fingers + thumb", "A chunky cartoon hand (41 bones)"),
            (3, "3 fingers + thumb", "The classic cartoon hand (47 bones)"),
            (4, "4 fingers + thumb", "A full hand (53 bones)"),
        ];
        Chips(hands.Select(h => (h.Fingers.ToString(), h.Label, (string?)h.Tip)), () => ((int)Doc.GetNumber("rig.fingers")).ToString(),
            id => Doc.Set("rig.fingers", id == "0" ? null : JsonValue.Create(int.Parse(id))));
        Note("Hands with joints curl in every animation: they grip tools, make fists, point and wave. Unity, Godot and Unreal map the finger bones on their own.");

        H2("Skin");
        var skins = new WrapPanel();
        var swatches = new List<(string Color, Button Button)>();
        foreach (var c in Catalog.SkinTones)
        {
            var b = new Button { Width = 26, Height = 26, Margin = new Thickness(0, 0, 5, 5), Padding = new Thickness(0), Background = ColorPicker.ToBrush(c), ToolTip = c };
            b.Click += (_, _) => Doc.Set("body.skin", JsonValue.Create(c), b);
            swatches.Add((c, b));
            skins.Children.Add(b);
        }
        var custom = Color("", "body.skin", skins);
        custom.Margin = new Thickness(4, 0, 0, 5);
        custom.ToolTip = "Any colour";
        OnSync(() =>
        {
            var skin = Doc.GetString("body.skin");
            foreach (var (c, b) in swatches) b.BorderBrush = c == skin ? Res<System.Windows.Media.Brush>("Text") : Res<System.Windows.Media.Brush>("Line");
        });
        Add(skins);

        // the fine shape sliders, grouped the way the core groups them
        string group = "";
        foreach (var s in Catalog.ShapeSliders)
        {
            if (s.Group != group)
            {
                group = s.Group;
                H2(group);
                if (group == "Arms")
                    Btn("↔ Auto-fit arm & leg spread", AutoSpread, "Sets the two spread values so hanging arms clear the hips and belly and the thighs clear each other, in every animation");
                if (group == "Head")
                    Chips(Catalog.HeadPresets.Select(p => (p.Id, p.Label, (string?)"Head shape preset: sets the head values, then tweak them")), () => null,
                        id => _ = Ctx.ApplyOp(new { kind = "headPreset", recipe = Doc.Clone(), preset = id }));
            }
            Number(s.Label, $"body.shape.{s.Key}", -1, 1, sign: true, def: () => 0);
        }

        H2("Reset");
        Btn("Reset all shape values to 0", () => Doc.Set("body.shape", new JsonObject()));
    }

    private async void AutoSpread()
    {
        var reply = await Ctx.ApplyOp(new { kind = "autoSpread", recipe = Doc.Clone() });
        var arms = reply?["arms"]?.GetValue<double>() ?? 0;
        var legs = reply?["legs"]?.GetValue<double>() ?? 0;
        Ctx.Toast(arms > 0 || legs > 0 ? $"Arms out {arms:0}°, legs out {legs:0}°" : "This body already clears: no spread needed");
    }
}
