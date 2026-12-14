// XM-Bettbox-Fix v3（极简呈现版）：只改 proxy-groups 的呈现，不动 rules、DNS、TUN、节点参数。
// 机场原总入口（顺畅网络）同名保留并放在第一位，成员只放地区手动/自动对——原规则里指向
// “顺畅网络”的条目一字不改，自动跟随新总入口的选择。其他原有策略组全部保留但 hidden，
// 规则引用它们时照常生效，只是不再出现在列表里。没有 AI/Google 组，不插入、不改写任何规则。
function main(config) {
  const old = Array.isArray(config["proxy-groups"]) ? config["proxy-groups"] : [];
  const nodes = Array.isArray(config.proxies) ? config.proxies : [];
  const proxyProviders = config["proxy-providers"] || {};
  const providers = Object.keys(proxyProviders);
  const runtime = providers.length > 0;
  if (!nodes.length && !runtime) return config;
  const url = "https://www.gstatic.com/generate_204";
  const defs=[
    ["香港","🇭🇰",/香港|Hong\s*Kong|\bHK\b/i],
    ["台湾","🇹🇼",/台湾|臺灣|台灣|台北|臺北|Taiwan|\bTW\b/i],
    ["日本","🇯🇵",/日本|东京|東京|大阪|Japan|\bJP\b/i],
    ["美国","🇺🇸",/美国|美國|United\s*States|\bUSA?\b/i],
    ["韩国","🇰🇷",/韩国|韓國|Korea|\bKR\b/i],
    ["新加坡","🇸🇬",/新加坡|Singapore|\bSG\b/i],
    ["英国","🇬🇧",/英国|英國|United\s*Kingdom|\b(?:UK|GB)\b/i],
    ["越南","🇻🇳",/越南|Vietnam|\bVN\b/i],
    ["泰国","🇹🇭",/泰国|泰國|Thailand|\bTH\b/i],
    ["马来西亚","🇲🇾",/马来西亚|馬來西亞|Malaysia|\bMY\b/i],
    ["印度尼西亚","🇮🇩",/印度尼西亚|印度尼西亞|印尼|Indonesia|\bID\b/i],
    ["印度","🇮🇳",/印度(?!尼)|India|\bIN\b/i],
    ["德国","🇩🇪",/德国|德國|Germany|\bDE\b/i],
    ["法国","🇫🇷",/法国|法國|France|\bFR\b/i],
    ["荷兰","🇳🇱",/荷兰|荷蘭|Netherlands|\bNL\b/i],
    ["加拿大","🇨🇦",/加拿大|Canada|\bCA\b/i],
    ["澳大利亚","🇦🇺",/澳大利亚|澳大利亞|澳洲|Australia|\bAU\b/i],
    ["菲律宾","🇵🇭",/菲律宾|菲律賓|Philippines|\bPH\b/i],
    ["澳门","🇲🇴",/澳门|澳門|Macau|Macao|\bMO\b/i],
    ["中国","🇨🇳",/中国|中國|China|\bCN\b/i]
  ];
  // Keep real dependency groups, not proxy replacements for them.
  const oldByName = new Map(old.filter(g=>g && g.name).map(g=>[g.name,g]));
  const protectedNames = new Set();
  function protect(name) {
    if (!oldByName.has(name) || protectedNames.has(name)) return;
    protectedNames.add(name);
    const g = oldByName.get(name);
    if (Array.isArray(g.proxies)) g.proxies.forEach(protect);
  }
  for (const p of nodes) if (p) protect(p["dialer-proxy"]);
  for (const p of Object.values(proxyProviders)) {
    if (!p) continue;
    protect(p.proxy);
    if (p.override) protect(p.override["dialer-proxy"]);
  }
  for (const p of Object.values(config["rule-providers"] || {})) if (p) protect(p.proxy);
  const dns = JSON.stringify(config.dns || {});
  for (const n of oldByName.keys()) {
    if (dns.includes("#" + n) || dns.includes(JSON.stringify(n))) protect(n);
  }
  // GLOBAL is reserved by Bettbox/Mihomo; a configuration depending on a
  // custom GLOBAL cannot be safely re-mapped without changing that dependency.
  if (protectedNames.has("GLOBAL")) {
    console.warn("XM: 原配置直接依赖自定义 GLOBAL；保留原配置，未重写分组。");
    return config;
  }
  const nodeNames = nodes.filter(p=>p && typeof p.name==="string").map(p=>p.name);
  const used = new Set([...nodeNames,...providers,...[...oldByName.keys()].filter(n=>n!=="顺畅网络"),"GLOBAL","DIRECT","REJECT","REJECT-DROP","PASS","COMPATIBLE"]);
  const fresh = label => {
    let name = label;
    while (used.has(name)) name += " ·";
    used.add(name);
    return name;
  };
  const top = fresh(oldByName.has("顺畅网络") ? "顺畅网络" : "XM 总入口");
  const meta = /剩余流量|剩餘流量|套餐到期|到期时间|到期時間|订阅到期|訂閱到期|下次重置|请勿分享|請勿分享|官网地址|官網地址|更新订阅|更新訂閱/i;
  const buckets = new Map();
  for (const n of nodeNames) {
    if (!n || meta.test(n)) continue;
    const f = n.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);
    // Region text takes precedence over flags, as in the original XM.
    const d = defs.find(x=>x[2].test(n)) || (f && defs.find(x=>x[1]===f[0]));
    const key = d ? d[1]+" "+d[0] : f ? f[0]+" "+Array.from(f[0],x=>String.fromCharCode(x.codePointAt(0)-127397)).join("") : "其他地区";
    if (!buckets.has(key)) buckets.set(key, new Set());
    buckets.get(key).add(n);
  }
  if (!buckets.size && !runtime) return config;
  const choices = [], regional = [];
  const select = (name, members) => ({name,type:"select",proxies:[...new Set(members)],url,hidden:false});
  const speed = (name, members) => ({name,type:"url-test",proxies:members,url,interval:600,tolerance:50,lazy:true,hidden:false});
  // 只有纯 provider 订阅（脚本阶段看不到节点名）才预建全部地区组；
  // 已有内联节点时只建实际存在的地区，避免 Bettbox 里多出一排空组和“全部节点自动”。
  if (runtime && !buckets.size) {
    for (const [country, flag] of defs) {
      const k = flag + " " + country;
      if (!buckets.has(k)) buckets.set(k, new Set());
    }
    if (!buckets.has("其他地区")) buckets.set("其他地区",new Set());
  }

  const keyToDef = new Map(defs.map(d=>[d[1]+" "+d[0],d]));
  const known = defs.map(d=>d[2].source+"|"+d[1]).join("|");
  for (const k of new Set([...keyToDef.keys(),...buckets.keys()])) {
    if (!buckets.has(k)) continue;
    const members = [...buckets.get(k)], d = keyToDef.get(k);
    const providerMatch = runtime && (d || k==="其他地区");
    const manual = fresh(k), autoName = providerMatch || members.length>1 ? fresh(k+"自动") : null;
    const g = select(manual, autoName ? [autoName,...members] : members);
    regional.push(g);
    choices.push(manual);
    if (autoName) {
      const auto = speed(autoName,members);
      if (providerMatch) {
        for (const region of [g,auto]) {
          region.use = providers.slice();
          if (d) region.filter = "(?i)(?:" + d[2].source + "|" + d[1] + ")";
          region["exclude-filter"] = "(?i)(?:" + meta.source + (d?"":"|"+known) + ")";
          region["empty-fallback"] = "REJECT";
        }
      }
      regional.push(auto);
      choices.push(autoName);
    }
  }
  const root = select(top,choices);
  const groups = [root,...regional,...old.filter(g=>g && g.name!==top).map(g=>({...g,hidden:true}))];
  config["proxy-groups"] = groups;
  return config;
}
