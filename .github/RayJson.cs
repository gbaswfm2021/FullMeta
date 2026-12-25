// Adapt the legacy serializer API to the self-contained Linux .NET runtime.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
namespace System.Web.Script.Serialization {
    public class JavaScriptSerializer {
        public int MaxJsonLength {get;set;}
        public string Serialize(object input) => JsonSerializer.Serialize(input, new JsonSerializerOptions{IncludeFields=true});
        public object DeserializeObject(string input) {
            using var doc = JsonDocument.Parse(input);
            return ConvertValue(doc.RootElement);
        }
        static object ConvertValue(JsonElement item) => item.ValueKind switch {
            JsonValueKind.Object => item.EnumerateObject().ToDictionary(x=>x.Name,x=>ConvertValue(x.Value)),
            JsonValueKind.Array => item.EnumerateArray().Select(ConvertValue).ToArray(),
            JsonValueKind.String => item.GetString(),
            JsonValueKind.Number => item.GetDouble(),
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => null
        };
    }
}
