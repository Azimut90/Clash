// Clash Mi override for an existing subscription. The active profile supplies the subscription URL and credentials.
function main(config) {
  const nodes = config.proxies || [];
  const groups = config["proxy-groups"] || [];
  const providers = config["proxy-providers"] || {};
  const sources = Object.keys(providers);
  const ruleProviders = config["rule-providers"] || {};
  // Keep the subscription's final MATCH rule and route its named group through Main Route.
  const oldRules = config.rules || [];
  const end = oldRules.findIndex(rule => /^\s*(?:MATCH|FINAL)\s*,/i.test(rule));
  const last = end >= 0 ? oldRules[end] : "";
  const target = (last.split(",")[1] || "").trim();
  const aliases = ["→ Remnawave", "BlancVPN"];
  if (!aliases.includes(target) && groups.some(g => g.name === target)) aliases.push(target);
  const used = new Set(["DIRECT", "REJECT", ...sources, ...Object.keys(ruleProviders)]);
  for (const item of [...nodes, ...groups]) used.add(item.name);

  function nameFor(base) {
    let name = base;
    for (let n = 2; used.has(name); n++) name = base + " (" + n + ")";
    used.add(name);
    return name;
  }

  const mainRoute = nameFor("Main Route");
  const auto = nameFor("Auto Select");
  const manual = nameFor("Manual Select");
  const manualProtected = nameFor("Manual with Fallback");
  const transit = nameFor("Auto Transit");
  const via = nameFor("US via Transit");
  const usExit = nameFor("US Exit");
  const directUS = nameFor("Auto US");
  const pandora = nameFor("US with Fallback");
  const testUrl = "https://www.gstatic.com/generate_204";

  // Use the same country flags and service markers as the Stash override.
  const noAuto = /🇷🇺|🇧🇾|🇺🇦|🚀|❗/;
  const noTransit = /🇷🇺|🇺🇦|🇺🇸|🚀|❗/;
  const service = /🚀|❗/;
  const us = /🇺🇸/;
  const special = "Direct|Reject|RejectDrop|Reject-Drop|Compatible|Pass|PassRule|Pass-Rule|DNS";
  const specialTypes = new Set(special.toLowerCase().split("|"));
  const real = nodes.filter(node => !specialTypes.has(String(node.type).toLowerCase()));
  const usNodes = real.filter(node => us.test(node.name) && !service.test(node.name));

  function pool(name, type, choices, use, include, exclude, interval) {
    const g = { name, type, "empty-fallback": "REJECT", "exclude-type": special };
    if (choices.length || !use.length) g.proxies = choices.length ? choices : ["REJECT"];
    if (use.length) g.use = use;
    if (include) g.filter = include.source;
    if (exclude) g["exclude-filter"] = exclude.source;
    if (type === "url-test") Object.assign(g, { url: testUrl, interval, tolerance: 100, lazy: true });
    return g;
  }
  function fallback(name, choices, hidden) {
    return { name, type: "fallback", proxies: choices, url: testUrl, interval: 150, lazy: true, hidden };
  }
  function select(name, choices, hidden) {
    return { name, type: "select", proxies: choices, hidden };
  }

  // Pair each US node listed in the profile with a transit route to the same exit.
  const copies = [];
  const pairs = [];
  for (const node of usNodes) {
    const copyName = nameFor(node.name + " [via transit]");
    copies.push({ ...node, name: copyName, "dialer-proxy": transit });
    pairs.push(fallback(nameFor(node.name + " [US Exit]"), [node.name, copyName], true));
  }

  // The core refreshes both the original proxy provider and its transit copy.
  const viaSources = [];
  for (const sourceName of sources) {
    const source = providers[sourceName];
    // On the first download, the provider's own nodes are still unavailable.
    if (source.type === "http" && !source.proxy) source.proxy = "DIRECT";
    source["health-check"] = { ...(source["health-check"] || {}), enable: true, url: testUrl,
      interval: 150, lazy: true, "expected-status": 204 };
    const override = { ...(source.override || {}), "dialer-proxy": transit };
    override["additional-suffix"] = (override["additional-suffix"] || "") + " [via transit]";
    const copy = { ...source, override };
    if (source.type === "http") {
      // Use separate cache files because the two providers refresh independently.
      let hash = 2166136261;
      for (const c of sourceName + "|" + source.url) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
      copy.path = "./providers/stash-routing/transit-" + (hash >>> 0).toString(16) + ".yaml";
    }
    if (source.type === "inline" && Array.isArray(source.payload) && !source.override &&
        !source.filter && !source["exclude-filter"] && !source["exclude-type"]) {
      copy.payload = source.payload.filter(node => us.test(node.name) && !service.test(node.name));
      if (!copy.payload.length) continue;
    }
    const copyName = nameFor(sourceName + " [US transit]");
    providers[copyName] = copy;
    viaSources.push(copyName);
  }

  const names = arr => arr.map(item => item.name);
  const originalGroupNames = new Set(groups.map(group => group.name));
  const nodeNames = new Set(nodes.map(node => node.name));
  const aliasGroups = aliases.filter(a => originalGroupNames.has(a) || !nodeNames.has(a));
  const configGroups = [
    select(mainRoute, [auto, manualProtected, via], false),
    pool(auto, "url-test", names(real.filter(n => !noAuto.test(n.name))), sources, null, noAuto, 300),
    fallback(manualProtected, [manual, auto], false),
    pool(manual, "select", names(real), sources),
    { ...pool(transit, "url-test", names(real.filter(n => !noTransit.test(n.name))), sources, null, noTransit, 150), hidden: true },
    { ...pool(via, "url-test", names(copies), viaSources, us, service, 150), timeout: 10000, hidden: true },
    pool(directUS, "url-test", names(usNodes), sources, us, service, 150),
    pool(usExit, "select", [directUS, ...names(pairs)], sources, us, service),
    fallback(pandora, [usExit, via, directUS], false),
    ...pairs, ...aliasGroups.map(a => select(a, [mainRoute], true)),
    ...groups.filter(g => !aliasGroups.includes(g.name))
  ];
  config.mode = "rule";
  config.proxies = [...nodes, ...copies];
  config["proxy-providers"] = providers;
  config["proxy-groups"] = configGroups;

  const hagezi = nameFor("hagezi-pro-plus-mini");
  ruleProviders[hagezi] = { type: "http", behavior: "domain", format: "mrs", interval: 86400,
    url: "https://github.com/Erfan4700/HaGeZi_BlockLists_Compiled_format/releases/download/latest/HageziProPlusMini.mrs",
    path: "./rules/stash-routing/hagezi-pro-plus-mini.mrs" };
  // Keep subscription rules before the catch-all. Preserve the final MATCH if it leads to Main Route.
  const catchall = (aliasGroups.includes(target) || target === mainRoute) ? last : "MATCH," + mainRoute;
  config.rules = [
    "RULE-SET," + hagezi + ",REJECT",
    ...["pandora.com", "p-cdn.us", "p-cdn.com", "ifconfig.net"].map(d => "DOMAIN-SUFFIX," + d + "," + pandora),
    "GEOSITE,apple,DIRECT", "GEOSITE,category-ru,DIRECT", "GEOIP,RU,DIRECT",
    "DOMAIN-SUFFIX,xn--90ais,DIRECT", "DOMAIN-SUFFIX,by,DIRECT", "GEOIP,BY,DIRECT",
    "DOMAIN-SUFFIX,kg,DIRECT", "GEOIP,KG,DIRECT",
    ...oldRules.slice(0, end < 0 ? oldRules.length : end), catchall
  ];
  config["rule-providers"] = ruleProviders;
  config.dns = { ...(config.dns || {}), enable: true, "default-nameserver": ["94.140.14.14", "94.140.15.15"],
    nameserver: ["https://dns.adguard-dns.com/dns-query"] };
  return config;
}
