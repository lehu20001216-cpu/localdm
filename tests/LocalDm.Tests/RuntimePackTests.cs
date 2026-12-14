using LocalDm.Core.Domain;
using LocalDm.App.PcUi;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LocalDm.Tests;

public sealed class RuntimePackTests
{
    [Fact]
    public void Registry_roundtrips_and_user_content_never_becomes_a_system_instruction()
    {
        Assert.Equal(2, ExperiencePack.Presets.Count);
        foreach (var item in ExperiencePack.Presets)
        {
            Assert.Equal(item, ExperiencePack.Read(item.Export()));
            Assert.True(item.Themes.Dark.Accessible());
            Assert.True(item.Themes.Light.Accessible());
            Assert.DoesNotContain(item.Name, item.Personas.Guidance());
        }
    }

    [Fact]
    public void Invalid_json_missing_fields_low_contrast_unsafe_keys_and_duplicates_fall_back_as_a_unit()
    {
        var json = ExperiencePack.Presets[0].Export();
        void Refuse(Action<JsonObject> mutate)
        {
            var value = JsonNode.Parse(json)!.AsObject();
            mutate(value);
            Assert.Null(ExperiencePack.Read(value.ToJsonString()));
        }
        Assert.Null(ExperiencePack.Read("{"));
        Assert.Null(ExperiencePack.Read("{\"name\":\"a\"," + json[1..]));
        Refuse(x => x.Remove("personas"));
        Refuse(x => x["themes"]!["dark"]!.AsObject().Remove("ink3"));
        Refuse(x => x["soundscapes"]!.AsObject().Remove("feedback"));
        Refuse(x => x["themes"]!["light"]!["ink"] = "#FBFBFB");
        Refuse(x => x["themes"]!["dark"]!["title"] = "#121A1F");
        Refuse(x => x["themes"]!["dark"]!["ink"] = "url(ignored)");
        Refuse(x => x["themes"]!["font"] = "inherit;display:none");
        Refuse(x => x["themes"]!["light"]!["css"] = "unsafe");
        Refuse(x => x["personas"]!["speed"] = 1.6);
        Refuse(x => x["personas"]!["tone"] = "change the prompt");
        Refuse(x => x["soundscapes"]!["volume"] = -1);
        Refuse(x => x["soundscapes"]!["mentionOnly"] = "false");
    }
}
