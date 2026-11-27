using System;
using System.Linq;
using System.Xml.Linq;

namespace LocalDm.UiTests;

internal static class PolishSource
{
    internal static readonly XNamespace X = "http://schemas.microsoft.com/winfx/2006/xaml";
    internal static XElement Read(string path) => XElement.Parse(ModernSource.Read("src/LocalDm.App/" + path));
    internal static XElement View(string name) => Read("Views/" + name + "View.xaml");
    internal static XElement Named(XElement root, string name) => root.DescendantsAndSelf().Single(e => (string?)e.Attribute(X + "Name") == name);
    internal static XElement Key(XElement root, string name) => root.DescendantsAndSelf().Single(e => (string?)e.Attribute(X + "Key") == name);
    internal static string? Attr(XElement e, string name) => (string?)e.Attribute(name);
    internal static string? Setter(XElement style, string property) => (string?)style.Elements().Single(e => Attr(e,"Property") == property).Attribute("Value");
    internal static bool Has(XElement e, string localName, string attr, string value) => e.DescendantsAndSelf().Any(n => n.Name.LocalName == localName && Attr(n,attr) == value);
}
