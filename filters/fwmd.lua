-- fwmd.lua: FieldWorks Linguistic Markdown (FWMD) renderer and checker.
--
-- Render:  pandoc -f commonmark_x-smart-emoji-alerts-tex_math_dollars-definition_lists-task_lists-implicit_header_references \
--                 -L filters/fwmd.lua -t html file.md
-- Check:   same reader plus +sourcepos, and  -M fwmd-check=true -t native -o /dev/null
--          Diagnostics go to stderr as JSON lines; the exit status is 1 when any has severity "error".
--
-- Spec: spec/fwmd.md. The TypeScript twin is packages/markdown-it-fwmd (same output, same rules).

local stringify = pandoc.utils.stringify

---------------------------------------------------------------------------
-- Diagnostics
---------------------------------------------------------------------------

local diagnostics = {}
local check_mode = false

local function json_str(s)
  s = tostring(s):gsub('[%c"\\]', function(c)
    local map = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
    return map[c] or string.format('\\u%04x', c:byte())
  end)
  return '"' .. s .. '"'
end

local function report(severity, code, line, message)
  diagnostics[#diagnostics + 1] = { seq = #diagnostics, severity = severity, code = code, line = line or 1, message = message }
end

-- "path@10:6-10:23" -> 10, 6
local function pos_of(el)
  local dp = el.attributes and el.attributes['data-pos']
  if not dp then return nil end
  local l, c = dp:match('(%d+):(%d+)%-%d+:%d+$')
  if l then return tonumber(l), tonumber(c) end
  return nil
end

---------------------------------------------------------------------------
-- Context: front matter
---------------------------------------------------------------------------

local ctx = { vernacular = nil, analysis = nil, ws = {}, ws_declared = false }

local function meta_str(m)
  if m == nil then return nil end
  local s = stringify(m)
  if s == '' then return nil end
  return s
end

local function read_meta(meta)
  ctx.vernacular = meta_str(meta.vernacular)
  ctx.analysis = meta_str(meta.analysis)
  local wsm = meta['writing-systems']
  if wsm and type(wsm) == 'table' then
    for tag, props in pairs(wsm) do
      ctx.ws_declared = true
      ctx.ws[tag] = {
        name = meta_str(props.name),
        font = meta_str(props.font),
        keyboard = meta_str(props.keyboard),
        direction = meta_str(props.direction),
      }
    end
  end
  local v = meta_str(meta.fwmd)
  if v and v ~= '1' then
    report('error', 'fwmd.version.unsupported', 1, 'fwmd: ' .. v .. ' is not supported (expected 1)')
  end
end

---------------------------------------------------------------------------
-- BCP 47 shape, script and direction
---------------------------------------------------------------------------

local function split(s, sep)
  local out = {}
  for part in (s .. sep):gmatch('(.-)' .. sep:gsub('%p', '%%%0')) do out[#out + 1] = part end
  return out
end

local function valid_tag(tag)
  local parts = split(tag, '-')
  local first = parts[1]
  if #parts == 1 and first:lower() ~= 'x' then
    return first:match('^%a%a%a?$') ~= nil
  end
  if first:match('^%a%a%a?$') == nil and first:lower() ~= 'x' then return false end
  for i = 2, #parts do
    if not parts[i]:match('^%w+$') or #parts[i] > 8 then return false end
  end
  return #parts >= 1 and (first:lower() ~= 'x' or #parts >= 2)
end

local RTL_SCRIPTS = { Arab = 1, Hebr = 1, Syrc = 1, Thaa = 1, Nkoo = 1, Adlm = 1, Rohg = 1, Mand = 1, Samr = 1 }
local RTL_LANGS = { ar = 1, he = 1, iw = 1, fa = 1, ur = 1, ps = 1, sd = 1, yi = 1, dv = 1, ug = 1, ckb = 1, syr = 1, arc = 1 }

-- Step 4 of the resolution order: direction from the script (explicit, or the language's default).
local function script_direction(tag)
  local parts = split(tag, '-')
  for i = 2, #parts do
    if parts[i] == 'x' then break end
    if #parts[i] == 4 and parts[i]:match('^%a+$') then
      local s = parts[i]:sub(1, 1):upper() .. parts[i]:sub(2):lower()
      return RTL_SCRIPTS[s] and 'rtl' or nil
    end
  end
  if RTL_LANGS[parts[1]:lower()] then return 'rtl' end
  return nil
end

-- Returns direction (to emit, or nil) and font (or nil) for a tag.
local function resolve_ws(tag)
  local fm = ctx.ws[tag] or {}
  local dir = fm.direction
  if dir ~= 'ltr' and dir ~= 'rtl' then dir = nil end
  if not dir then dir = script_direction(tag) end -- emits only rtl
  return dir, fm.font
end

local function esc(s)
  return (s:gsub('&', '&amp;'):gsub('<', '&lt;'):gsub('>', '&gt;'):gsub('"', '&quot;'))
end

-- lang/dir/style attribute string for raw HTML
local function html_lang_attrs(tag)
  if not tag then return '' end
  local dir, font = resolve_ws(tag)
  local s = ' lang="' .. esc(tag) .. '"'
  if dir then s = s .. ' dir="' .. dir .. '"' end
  if font then s = s .. ' style="font-family: \'' .. esc(font) .. '\'"' end
  return s
end

---------------------------------------------------------------------------
-- Spans and divs
---------------------------------------------------------------------------

local function has_class(el, c)
  for _, k in ipairs(el.classes) do if k == c then return true end end
  return false
end

local function drop_class(el, c)
  local out = {}
  for _, k in ipairs(el.classes) do if k ~= c then out[#out + 1] = k end end
  el.classes = out
end

-- Resolve .v/.a/lang/dir/font on a Span or Div. Returns the language tag or nil.
local function resolve_element(el, line)
  el.attributes['data-pos'] = nil
  local has_v, has_a = has_class(el, 'v'), has_class(el, 'a')
  local tag = el.attributes.lang
  if (has_v or has_a) and tag then
    report('error', 'fwmd.lang.duplicate', line, '.v/.a and lang= on the same element')
    return nil
  elseif has_v and has_a then
    report('error', 'fwmd.lang.duplicate', line, '.v and .a on the same element')
    return nil
  elseif has_v then
    if not ctx.vernacular then
      report('error', 'fwmd.lang.no-vernacular', line, '.v used but front matter has no vernacular:')
      return nil
    end
    tag = ctx.vernacular
    drop_class(el, 'v')
  elseif has_a then
    if not ctx.analysis then
      report('error', 'fwmd.lang.no-analysis', line, '.a used but front matter has no analysis:')
      return nil
    end
    tag = ctx.analysis
    drop_class(el, 'a')
  end
  if not tag then return nil end
  if not valid_tag(tag) then
    report('error', 'fwmd.lang.invalid-tag', line, 'not a BCP 47 tag: ' .. tag)
    return nil
  end
  if ctx.ws_declared and not ctx.ws[tag] and tag ~= ctx.vernacular and tag ~= ctx.analysis then
    report('warning', 'fwmd.ws.undeclared', line, 'writing system ' .. tag .. ' is not in writing-systems')
  end
  el.attributes.lang = tag
  local dir, font = resolve_ws(tag)
  if dir and not el.attributes.dir then el.attributes.dir = dir end
  if font then
    local st = "font-family: '" .. font .. "'"
    if el.attributes.style then st = st .. '; ' .. el.attributes.style end
    el.attributes.style = st
  end
  return tag
end

-- babel-known tags that Pandoc's LaTeX writer handles itself
local BABEL = { en = 1, fr = 1, de = 1, es = 1, it = 1, pt = 1, ru = 1, ar = 1, he = 1, fa = 1, el = 1, nl = 1 }

local function is_latex()
  return FORMAT:match('latex') or FORMAT:match('beamer')
end

local function latex_switch_needed(tag)
  if not tag or not is_latex() then return false end
  local _, font = resolve_ws(tag)
  return font ~= nil or not BABEL[split(tag, '-')[1]:lower()]
end

local function on_span(el)
  if el.attributes.wrapper then return el.content end
  local line = pos_of(el) or 1
  local tag = resolve_element(el, line)
  if latex_switch_needed(tag) then
    local out = { pandoc.RawInline('latex', '{\\fwmdswitch{' .. tag .. '}') }
    for _, i in ipairs(el.content) do out[#out + 1] = i end
    out[#out + 1] = pandoc.RawInline('latex', '}')
    return out
  end
  return el
end

local gloss_div_handler -- set below

local function on_div(el)
  if el.attributes.wrapper then return el.content end
  local line = pos_of(el) or 1
  local tag = resolve_element(el, line)
  if latex_switch_needed(tag) then
    local out = { pandoc.RawBlock('latex', '\\begingroup\\fwmdswitch{' .. tag .. '}') }
    for _, b in ipairs(el.content) do out[#out + 1] = b end
    out[#out + 1] = pandoc.RawBlock('latex', '\\endgroup')
    return out
  end
  return el
end

---------------------------------------------------------------------------
-- Gloss fences
---------------------------------------------------------------------------

local KNOWN = { tx = true, mb = true, ge = true, ft = true, lt = true, nt = true }
local SINGLE = { tx = true, mb = true, ge = true }

-- tokens -> words -> morphemes. A token joins its neighbour when it ends with
-- "-" or "=" or the neighbour starts with one. Inside a token, "-" and "=" separate morphemes.
local function is_sep(ch) return ch == '-' or ch == '=' end

local function morphs_of_token(tok)
  local out = {}
  local n = #tok
  local i = 1
  while i <= n do
    while i <= n and is_sep(tok:sub(i, i)) do i = i + 1 end
    if i > n then break end
    local s = i
    while i <= n and not is_sep(tok:sub(i, i)) do i = i + 1 end
    local e = i - 1
    local from = s
    if s > 1 and is_sep(tok:sub(s - 1, s - 1)) and s - 1 == 1 then from = 1 end
    local to = e
    if e < n and is_sep(tok:sub(e + 1, e + 1)) then to = e + 1 end
    out[#out + 1] = tok:sub(from, to)
  end
  return out
end

local function words_of_line(text)
  local words, cur, prev_join = {}, nil, false
  for tok in text:gmatch('%S+') do
    local starts_join = is_sep(tok:sub(1, 1))
    if cur and not (prev_join or starts_join) then
      words[#words + 1] = cur
      cur = nil
    end
    cur = cur or {}
    for _, m in ipairs(morphs_of_token(tok)) do cur[#cur + 1] = m end
    prev_join = is_sep(tok:sub(-1))
  end
  if cur then words[#words + 1] = cur end
  return words
end

-- Parse the fence body. Returns gloss table (or nil when structurally invalid) and records diagnostics.
local function parse_gloss(text, fence_line)
  local tiers, ok = {}, true
  local seen = {}
  local lineno = fence_line
  for raw in (text .. '\n'):gmatch('(.-)\r?\n') do
    lineno = lineno + 1
    if raw:match('%S') then
      local mk, rest = raw:match('^\\(%a%a)(.*)$')
      if not mk then
        report('error', 'fwmd.gloss.bad-line', lineno, 'a gloss line must start with a tier marker such as \\tx-seh')
        ok = false
      else
        local tag, body = rest:match('^%-([%w%-]*)%s+(.*)$')
        if not tag then
          local b = rest:match('^%s+(.*)$')
          if b then body = b elseif rest == '' then body = '' end
        end
        if body == nil then
          report('error', 'fwmd.gloss.bad-line', lineno, 'malformed tier marker')
          ok = false
        elseif not KNOWN[mk] then
          report('error', 'fwmd.gloss.unknown-tier', lineno, 'unknown tier marker \\' .. mk)
          ok = false
        else
          if not tag then
            report('error', 'fwmd.gloss.missing-lang', lineno, 'tier \\' .. mk .. ' has no BCP 47 suffix')
          elseif not valid_tag(tag) then
            report('error', 'fwmd.lang.invalid-tag', lineno, 'not a BCP 47 tag: ' .. tag)
            tag = nil
          end
          local key = SINGLE[mk] and mk or (mk .. '-' .. (tag or ''))
          if seen[key] then
            report('error', 'fwmd.gloss.duplicate-tier', lineno, 'tier \\' .. mk .. ' appears twice')
            ok = false
          end
          seen[key] = true
          tiers[#tiers + 1] = { marker = mk, tag = tag, text = body:gsub('%s+$', ''), line = lineno }
        end
      end
    end
  end
  if not ok then return nil end
  local by = {}
  for _, t in ipairs(tiers) do if SINGLE[t.marker] then by[t.marker] = t end end
  if not by.tx then
    report('error', 'fwmd.gloss.missing-tx', fence_line, 'a gloss needs a \\tx tier')
    return nil
  end
  if (by.mb == nil) ~= (by.ge == nil) then
    report('error', 'fwmd.gloss.missing-tier', (by.mb or by.ge).line, '\\mb and \\ge go together')
    return nil
  end
  local g = { tiers = tiers, txwords = {}, by = by }
  for w in by.tx.text:gmatch('%S+') do g.txwords[#g.txwords + 1] = w end
  if by.mb then
    g.mbwords = words_of_line(by.mb.text)
    g.gewords = words_of_line(by.ge.text)
    if #g.mbwords ~= #g.txwords then
      report('error', 'fwmd.gloss.misaligned', by.mb.line,
        '\\mb has ' .. #g.mbwords .. ' words, \\tx has ' .. #g.txwords)
      return nil
    end
    if #g.gewords ~= #g.mbwords then
      report('error', 'fwmd.gloss.misaligned', by.ge.line,
        '\\ge has ' .. #g.gewords .. ' words, \\mb has ' .. #g.mbwords)
      return nil
    end
    for i = 1, #g.mbwords do
      if #g.mbwords[i] ~= #g.gewords[i] then
        report('error', 'fwmd.gloss.misaligned', by.ge.line,
          'word ' .. i .. ': \\ge has ' .. #g.gewords[i] .. ' morphemes, \\mb has ' .. #g.mbwords[i])
        return nil
      end
    end
  end
  return g
end

local FALLBACK = { tx = 'vernacular', mb = 'vernacular', ge = 'analysis', ft = 'analysis', lt = 'analysis', nt = 'analysis' }

local function tier_tag(t)
  return t.tag or ctx[FALLBACK[t.marker]]
end

local function gloss_html(g, id, number)
  local out = {}
  out[#out + 1] = '<div class="example"' .. (id and (' id="' .. esc(id) .. '"') or '') .. '>'
  out[#out + 1] = '<span class="example-number">(' .. number .. ')</span>'
  out[#out + 1] = '<table class="gloss">'
  local ncols = 0
  if g.mbwords then
    for _, w in ipairs(g.mbwords) do ncols = ncols + math.max(#w, 1) end
  else
    ncols = #g.txwords
  end
  for _, t in ipairs(g.tiers) do
    local a = html_lang_attrs(tier_tag(t))
    local row = '<tr class="' .. t.marker .. '">'
    if t.marker == 'tx' then
      for i, w in ipairs(g.txwords) do
        local span = g.mbwords and math.max(#g.mbwords[i], 1) or 1
        row = row .. '<td' .. (span > 1 and (' colspan="' .. span .. '"') or '') .. a .. '>' .. esc(w) .. '</td>'
      end
    elseif t.marker == 'mb' or t.marker == 'ge' then
      for _, w in ipairs(t.marker == 'mb' and g.mbwords or g.gewords) do
        for _, m in ipairs(w) do row = row .. '<td' .. a .. '>' .. esc(m) .. '</td>' end
      end
    else
      row = row .. '<td' .. (ncols > 1 and (' colspan="' .. ncols .. '"') or '') .. a .. '>' .. esc(t.text) .. '</td>'
    end
    out[#out + 1] = row .. '</tr>'
  end
  out[#out + 1] = '</table></div>'
  return table.concat(out, '\n')
end

local function latex_lang(tag, s)
  if tag and latex_switch_needed(tag) then return '{\\fwmdswitch{' .. tag .. '}' .. s .. '}' end
  return s
end

local function gloss_latex(g, id, _)
  local o = { '\\begin{exe}', '\\ex' .. (id and ('\\label{' .. id .. '}') or '') }
  local function join(words, tag)
    local t = {}
    for _, w in ipairs(words) do for _, m in ipairs(w) do t[#t + 1] = latex_lang(tag, m) end end
    return table.concat(t, ' ')
  end
  local gll_done = false
  for _, t in ipairs(g.tiers) do
    local tag = tier_tag(t)
    if t.marker == 'tx' and g.mbwords then
      o[#o + 1] = latex_lang(tag, t.text) .. '\\\\'
    elseif t.marker == 'tx' then
      o[#o + 1] = latex_lang(tag, t.text) .. '\\\\'
    elseif t.marker == 'mb' then
      o[#o + 1] = '\\gll ' .. join(g.mbwords, tag) .. '\\\\'
      gll_done = true
    elseif t.marker == 'ge' then
      o[#o + 1] = join(g.gewords, tier_tag(t)) .. '\\\\'
    elseif t.marker == 'ft' then
      o[#o + 1] = (gll_done and '\\trans ' or '') .. latex_lang(tag, t.text)
    elseif t.marker == 'lt' then
      o[#o + 1] = '\\\\ ' .. latex_lang(tag, t.text)
    else
      o[#o + 1] = '\\\\ \\textit{' .. latex_lang(tag, t.text) .. '}'
    end
  end
  o[#o + 1] = '\\end{exe}'
  return table.concat(o, '\n')
end

local gloss_numbers = {} -- id -> number
local gloss_counter = 0
local gloss_numbers_set = false

local function on_codeblock(el)
  local line = pos_of(el) or 1
  el.attributes['data-pos'] = nil
  if not has_class(el, 'gloss') then return nil end
  gloss_counter = gloss_counter + 1
  local number = gloss_counter
  local g = parse_gloss(el.text, line)
  if not g then
    local cls = 'gloss-invalid'
    return pandoc.RawBlock('html', '<pre class="' .. cls .. '"' ..
      (el.identifier ~= '' and (' id="' .. esc(el.identifier) .. '"') or '') .. '><code>' ..
      esc(el.text) .. '</code></pre>')
  end
  local id = el.identifier ~= '' and el.identifier or nil
  if is_latex() then
    return pandoc.RawBlock('latex', gloss_latex(g, id, number))
  elseif FORMAT:match('html') or FORMAT:match('epub') then
    return pandoc.RawBlock('html', gloss_html(g, id, number))
  else
    local lines = {}
    for _, t in ipairs(g.tiers) do lines[#lines + 1] = { pandoc.Str(t.text) } end
    return pandoc.Div({ pandoc.Para({ pandoc.Str('(' .. number .. ')') }), pandoc.LineBlock(lines) },
      pandoc.Attr(id or '', { 'example' }))
  end
end

local function on_link(el, line)
  el.attributes['data-pos'] = nil
  local id = el.target:match('^#(.+)$')
  if not id then return nil end
  local n = gloss_numbers[id]
  if n then
    if is_latex() then return pandoc.RawInline('latex', '\\ref{' .. id .. '}') end
    el.content = { pandoc.Str('(' .. n .. ')') }
    return el
  end
  local text = stringify(el.content)
  if text:match('^%(%d+%)$') then
    report('error', 'fwmd.ref.unknown', line, 'no gloss example has id ' .. id)
  end
  return nil
end

-- L3: checked only for shape
local function on_link_l3(el)
  local g = el.attributes.guid
  if g and not g:match('^%x%x%x%x%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$') then
    report('error', 'fwmd.link.bad-guid', pos_of(el) or 1, 'guid= is not a GUID: ' .. g)
  end
  local oid = el.target:match('^/objects/(.*)$')
  if oid and not oid:match('^%x%x%x%x%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$') then
    report('error', 'fwmd.link.bad-guid', pos_of(el) or 1, '/objects/ path is not a GUID: ' .. oid)
  end
end

---------------------------------------------------------------------------
-- Entry point
---------------------------------------------------------------------------

local function latex_header()
  local lines = { '\\providecommand{\\fwmdswitch}[1]{\\ifcsname fwmdfont@#1\\endcsname\\csname fwmdfont@#1\\endcsname\\fi}' }
  local tags = {}
  for tag, p in pairs(ctx.ws) do if p.font then tags[#tags + 1] = tag end end
  table.sort(tags)
  for _, tag in ipairs(tags) do
    lines[#lines + 1] = '\\expandafter\\newfontfamily\\csname fwmdfont@' .. tag .. '\\endcsname{' .. ctx.ws[tag].font .. '}'
  end
  return pandoc.RawBlock('latex', table.concat(lines, '\n'))
end

function Pandoc(doc)
  check_mode = doc.meta['fwmd-check'] ~= nil and stringify(doc.meta['fwmd-check']) == 'true'
  read_meta(doc.meta)

  -- pass 1: number the gloss examples in document order, collect ids
  local n = 0
  local seen = {}
  doc:walk({
    CodeBlock = function(cb)
      if has_class(cb, 'gloss') then
        n = n + 1
        if cb.identifier ~= '' then
          if seen[cb.identifier] then
            report('error', 'fwmd.gloss.duplicate-id', pos_of(cb) or 1, 'duplicate id ' .. cb.identifier)
          end
          seen[cb.identifier] = true
          gloss_numbers[cb.identifier] = n
        end
      end
    end,
  })

  -- pass 2: Links and CodeBlocks need their numbers; Span/Div/Link handlers share one walk
  local out = doc:walk({
    Span = on_span,
    Div = on_div,
    CodeBlock = on_codeblock,
    Link = function(el)
      local line = pos_of(el) or 1
      on_link_l3(el)
      return on_link(el, line)
    end,
  })

  if is_latex() then
    local hi = out.meta['header-includes']
    local list = {}
    if hi then
      if pandoc.utils.type(hi) == 'List' or pandoc.utils.type(hi) == 'Inlines' then
        for _, x in ipairs(hi) do list[#list + 1] = x end
      else
        list[#list + 1] = hi
      end
    end
    list[#list + 1] = latex_header()
    out.meta['header-includes'] = pandoc.MetaList(list)
  end

  if check_mode then
    table.sort(diagnostics, function(a, b) if a.line ~= b.line then return a.line < b.line end return a.seq < b.seq end)
    local failed = false
    for _, d in ipairs(diagnostics) do
      io.stderr:write(string.format('{"severity":%s,"code":%s,"line":%d,"message":%s}\n',
        json_str(d.severity), json_str(d.code), d.line, json_str(d.message)))
      if d.severity == 'error' then failed = true end
    end
    if failed then
      io.stderr:flush()
      os.exit(1)
    end
  end
  return out
end
