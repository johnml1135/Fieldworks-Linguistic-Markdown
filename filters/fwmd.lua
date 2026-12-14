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
local quiet = false -- true in the render pass, so each problem is reported once

local function json_str(s)
  s = tostring(s):gsub('[%c"\\]', function(c)
    local map = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
    return map[c] or string.format('\\u%04x', c:byte())
  end)
  return '"' .. s .. '"'
end

local function report(severity, code, line, message)
  if quiet then return end
  diagnostics[#diagnostics + 1] = { seq = #diagnostics, severity = severity, code = code, line = line or 1, message = message }
end

-- The input file's lines (CR removed), for columns and front matter lines. nil when the input is not a
-- file (stdin): the diagnostics then have no column.
local source_cache
local function source_lines()
  if source_cache ~= nil then return source_cache or nil end
  source_cache = false
  local files = PANDOC_STATE and PANDOC_STATE.input_files
  local path = files and files[1]
  if not path then return nil end
  local f = io.open(path, 'rb')
  if not f then return nil end
  local lines = {}
  for l in (f:read('a') .. '\n'):gmatch('(.-)\r?\n') do lines[#lines + 1] = l end
  f:close()
  source_cache = lines
  return lines
end

-- "path@10:6-10:23" -> 10, 6. A block inside a quote or list item has several ranges
-- ("path@9:3-10:1;10:3-11:1"): the first one is where it starts.
local function pos_of(el)
  local dp = el.attributes and el.attributes['data-pos']
  if not dp then return nil end
  local l, c = dp:match('^.*@(%d+):(%d+)%-%d+:%d+')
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

-- keyboard: `keyman:<id>` (id is [a-z0-9_]+) or `system:<layout>` (opaque, not empty). Spec R-L1-16.
local function valid_keyboard(v)
  return v:match('^keyman:[a-z0-9_]+$') ~= nil or v:match('^system:.*%S') ~= nil
end

local function unquote(v)
  v = v:match('^%s*(.-)%s*$')
  if #v > 1 and ((v:sub(1, 1) == '"' and v:sub(-1) == '"') or (v:sub(1, 1) == "'" and v:sub(-1) == "'")) then
    return v:sub(2, -2)
  end
  return v
end

-- The keyboard values under front matter writing-systems: with their line, in document order (block maps and
-- one-line flow maps). Read from the source lines, like markdown-it-fwmd, so both give the same line.
local function scan_keyboards(lines)
  local out = {}
  if #lines == 0 or not lines[1]:match('^%-%-%-[ \t]*$') then return out end
  local in_ws, child_indent, tag = false, -1, ''
  for i = 2, #lines do
    local raw = lines[i]
    if raw:match('^%-%-%-[ \t]*$') or raw:match('^%.%.%.[ \t]*$') then break end
    if raw:match('%S') and not raw:match('^%s*#') then
      local indent = #raw:match('^%s*')
      if indent == 0 then
        in_ws = raw:match('^writing%-systems%s*:%s*$') ~= nil
        child_indent = -1
      elseif in_ws then
        if child_indent < 0 then child_indent = indent end
        if indent == child_indent then
          local key, rest = raw:match('^%s*"([^"]*)"%s*:%s*(.*)$')
          if not key then key, rest = raw:match("^%s*'([^']*)'%s*:%s*(.*)$") end
          if not key then key, rest = raw:match('^%s*([^:%s][^:]-)%s*:%s*(.*)$') end
          if key then
            tag = key
            if rest:match('^{.*}%s*$') then
              local v = rest:match('[{,]%s*keyboard%s*:%s*("[^"]*")') or rest:match("[{,]%s*keyboard%s*:%s*('[^']*')")
                or rest:match('[{,]%s*keyboard%s*:%s*([^,}]*)')
              if v and unquote(v) ~= '' then out[#out + 1] = { tag = tag, value = unquote(v), line = i } end
            end
          end
        elseif indent > child_indent then
          local v = raw:match('^%s*keyboard%s*:%s*(.*)$')
          if v and unquote(v) ~= '' then out[#out + 1] = { tag = tag, value = unquote(v), line = i } end
        end
      end
    end
  end
  return out
end

local function read_meta(meta)
  ctx.vernacular = meta_str(meta.vernacular)
  ctx.analysis = meta_str(meta.analysis)
  local wsm = meta['writing-systems']
  if wsm and type(wsm) == 'table' then
    for tag, props in pairs(wsm) do
      ctx.ws_declared = true
      ctx.ws[tag:lower()] = {
        name = meta_str(props.name),
        font = meta_str(props.font),
        keyboard = meta_str(props.keyboard),
        direction = meta_str(props.direction),
      }
    end
  end
  local lines = source_lines()
  if lines then
    for _, k in ipairs(scan_keyboards(lines)) do
      if not valid_keyboard(k.value) then
        report('warning', 'fwmd.ws.bad-keyboard', k.line,
          'keyboard of ' .. k.tag .. ' is not keyman:<id> or system:<layout>: ' .. k.value)
      end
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

-- Step 4 of the resolution order: script defaults from a built-in table (spec L1, "Script defaults").
local RTL_SCRIPTS = { Arab = 1, Hebr = 1, Syrc = 1, Thaa = 1, Nkoo = 1, Adlm = 1, Rohg = 1, Mand = 1, Samr = 1 }
-- An SIL font where one exists for the script; otherwise the Noto family (Noto Sans where there is no Noto Serif).
local SCRIPT_FONT = {
  Latn = 'Charis SIL', Cyrl = 'Charis SIL', Grek = 'Gentium Plus',
  Arab = 'Scheherazade New', Hebr = 'Ezra SIL', Ethi = 'Abyssinica SIL', Deva = 'Annapurna SIL',
  Mymr = 'Padauk', Khmr = 'Mondulkiri',
  Taml = 'Noto Serif Tamil', Telu = 'Noto Serif Telugu', Knda = 'Noto Serif Kannada', Mlym = 'Noto Serif Malayalam',
  Beng = 'Noto Serif Bengali', Gujr = 'Noto Serif Gujarati', Guru = 'Noto Serif Gurmukhi', Orya = 'Noto Sans Oriya',
  Sinh = 'Noto Serif Sinhala', Thai = 'Noto Serif Thai', Laoo = 'Noto Serif Lao', Tibt = 'Noto Serif Tibetan',
  Hans = 'Noto Serif CJK SC', Hant = 'Noto Serif CJK TC', Jpan = 'Noto Serif CJK JP', Kore = 'Noto Serif CJK KR',
  Armn = 'Noto Serif Armenian', Geor = 'Noto Serif Georgian',
}
local IPA_FONT = 'Doulos SIL'

-- Step 3: the language's likely script from SIL langtags (generated: fwmd-likely-script.lua, next to this
-- filter), turned into a lookup on first use.
local likely
local function likely_script(lang)
  if not likely then
    likely = {}
    local dir = (PANDOC_SCRIPT_FILE or ''):match('^(.*)[/\\][^/\\]*$') or '.'
    for script, langs in pairs(dofile(dir .. '/fwmd-likely-script.lua')) do
      for l in langs:gmatch('%S+') do likely[l] = script end
    end
  end
  return likely[lang:lower()]
end

-- Returns script (or nil) and whether the tag has the fonipa variant.
local function script_of(tag)
  local parts = split(tag, '-')
  if parts[1]:lower() == 'x' then return nil, false end -- private use: nothing is known
  local script, ipa = nil, false
  for i = 2, #parts do
    local p = parts[i]
    if p:lower() == 'x' then break end
    if #p == 4 and p:match('^%a+$') and not script and not p:match('^[Qq][Aa][AaBb][A-Xa-x]$') then
      script = p:sub(1, 1):upper() .. p:sub(2):lower()
    elseif p:lower() == 'fonipa' then
      ipa = true
    end
  end
  if not script then script = likely_script(parts[1]) end
  return script, ipa
end

-- Returns direction (ltr, rtl or nil when unknown) and font (or nil) for a tag.
-- Per property: front matter first, then the script defaults (step 4).
local function resolve_ws(tag)
  local fm = ctx.ws[tag:lower()] or {}
  local script, ipa = script_of(tag)
  local dir = fm.direction
  if dir ~= 'ltr' and dir ~= 'rtl' then
    dir = nil
    if script then dir = RTL_SCRIPTS[script] and 'rtl' or 'ltr'
    elseif ipa then dir = 'ltr' end
  end
  local font = fm.font
  if not font then
    if ipa then font = IPA_FONT elseif script then font = SCRIPT_FONT[script] end
  end
  return dir, font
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

local function lc_eq(a, b) return a ~= nil and b ~= nil and a:lower() == b:lower() end

-- fwmd.ws.undeclared: a tag that is neither listed under writing-systems nor the vernacular or analysis.
local function check_declared(tag, line)
  if ctx.ws_declared and not ctx.ws[tag:lower()] and not lc_eq(tag, ctx.vernacular) and not lc_eq(tag, ctx.analysis) then
    report('warning', 'fwmd.ws.undeclared', line, 'writing system ' .. tag .. ' is not in writing-systems')
  end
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
  check_declared(tag, line)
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

local uses_gb4e = false
local latex_fonts = {} -- lower-case tag -> font, for the tags that got a switch

local function latex_switch_needed(tag)
  if not tag or not is_latex() then return false end
  local _, font = resolve_ws(tag)
  local needed = font ~= nil or not BABEL[split(tag, '-')[1]:lower()]
  if needed then latex_fonts[tag:lower()] = font or false end
  return needed
end

local function on_span(el)
  if el.attributes.wrapper then return el.content end
  local line = pos_of(el) or 1
  local tag = resolve_element(el, line)
  if latex_switch_needed(tag) then
    local out = { pandoc.RawInline('latex', '{\\fwmdswitch{' .. tag:lower() .. '}') }
    for _, i in ipairs(el.content) do out[#out + 1] = i end
    out[#out + 1] = pandoc.RawInline('latex', '}')
    return pandoc.Span(out) -- a plain Span keeps the walk going into the content
  end
  return el
end


local function on_div(el)
  if el.attributes.wrapper then return el.content end
  local line = pos_of(el) or 1
  local num = el.attributes['fwmd-num']
  el.attributes['fwmd-num'] = nil
  if num then
    local id = el.identifier ~= '' and el.identifier or nil
    if is_latex() then
      uses_gb4e = true
      local out = { pandoc.RawBlock('latex', '\\begin{exe}\\ex' .. (id and ('\\label{' .. id .. '}') or '') .. '\\begin{xlist}') }
      for _, b in ipairs(el.content) do out[#out + 1] = b end
      out[#out + 1] = pandoc.RawBlock('latex', '\\end{xlist}\\end{exe}')
      return pandoc.Div(out) -- a Div, not a list, so the walk still descends into the children
    end
    local head
    if FORMAT:match('html') or FORMAT:match('epub') then
      head = pandoc.RawBlock('html', '<span class="example-number">(' .. num .. ')</span>')
    else
      head = pandoc.Para({ pandoc.Str('(' .. num .. ')') })
    end
    table.insert(el.content, 1, head)
  end
  local tag = resolve_element(el, line)
  if latex_switch_needed(tag) then
    local out = { pandoc.RawBlock('latex', '\\begingroup\\fwmdswitch{' .. tag:lower() .. '}') }
    for _, b in ipairs(el.content) do out[#out + 1] = b end
    out[#out + 1] = pandoc.RawBlock('latex', '\\endgroup')
    return pandoc.Div(out)
  end
  return el
end

---------------------------------------------------------------------------
-- Gloss fences
---------------------------------------------------------------------------

local FALLBACK = { tx = 'vernacular', mb = 'vernacular', ge = 'analysis', ps = 'analysis', ft = 'analysis', lt = 'analysis', nt = 'analysis' }

local KNOWN = { tx = true, mb = true, ge = true, ps = true, ft = true, lt = true, nt = true }
local SINGLE = { tx = true, mb = true, ge = true, ps = true }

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
-- A tier has marker, tag (nil when absent), invalid (the written tag is not BCP 47), text and line.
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
        local tag, body = rest:match('^%-([^%s]*)%s+(.*)$')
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
          local invalid = false
          if tag and not valid_tag(tag) then
            report('error', 'fwmd.lang.invalid-tag', lineno, 'not a BCP 47 tag: ' .. tag)
            invalid = true
          elseif tag then
            check_declared(tag, lineno)
          else
            local def = ctx[FALLBACK[mk]]
            if not def then
              report('error', 'fwmd.gloss.missing-lang', lineno,
                'tier \\' .. mk .. ' has no language suffix and the front matter has no ' .. FALLBACK[mk] .. ':')
            end
          end
          local key = SINGLE[mk] and mk or (mk .. '-' .. ((tag or ctx[FALLBACK[mk]] or ''):lower()))
          if seen[key] then
            report('error', 'fwmd.gloss.duplicate-tier', lineno, 'tier \\' .. mk .. ' appears twice')
            ok = false
          end
          seen[key] = true
          tiers[#tiers + 1] = { marker = mk, tag = tag, invalid = invalid, text = body:gsub('%s+$', ''), line = lineno }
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
  if by.ps and not by.mb then
    report('error', 'fwmd.gloss.missing-tier', by.ps.line, '\\ps needs \\mb and \\ge: it aligns to the morphemes')
    return nil
  end
  if by.mb then
    g.mbwords = words_of_line(by.mb.text)
    g.gewords = words_of_line(by.ge.text)
    if by.ps then g.pswords = words_of_line(by.ps.text) end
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
    if g.pswords then
      if #g.pswords ~= #g.mbwords then
        report('error', 'fwmd.gloss.misaligned', by.ps.line,
          '\\ps has ' .. #g.pswords .. ' words, \\mb has ' .. #g.mbwords)
        return nil
      end
      for i = 1, #g.mbwords do
        if #g.mbwords[i] ~= #g.pswords[i] then
          report('error', 'fwmd.gloss.misaligned', by.ps.line,
            'word ' .. i .. ': \\ps has ' .. #g.pswords[i] .. ' morphemes, \\mb has ' .. #g.mbwords[i])
          return nil
        end
      end
    end
  end
  return g
end


-- The tag a tier is rendered in: its own, else the default for its type; none when the tag is invalid.
local function tier_tag(t)
  if t.invalid then return nil end
  return t.tag or ctx[FALLBACK[t.marker]]
end

-- Extension attributes on a gloss fence (anything but id, class and our own marks) are written as data-*.
local function ext_attrs(el)
  local keys = {}
  for k in pairs(el.attributes) do
    if not k:match('^fwmd%-') and k ~= 'data-pos' then keys[#keys + 1] = k end
  end
  table.sort(keys)
  local s = ''
  for _, k in ipairs(keys) do
    local name = (k:match('^data%-') or k:match('^aria%-')) and k or ('data-' .. k)
    s = s .. ' ' .. name .. '="' .. esc(el.attributes[k]) .. '"'
  end
  return s
end

-- kind is 'top' (a numbered example) or 'member' (a lettered member of an .example group).
local function gloss_html(g, id, label, kind, ext)
  local out = {}
  local idattr = (id and (' id="' .. esc(id) .. '"') or '') .. (ext or '')
  if kind == 'member' then
    out[#out + 1] = '<div class="example-member"' .. idattr .. '>'
    out[#out + 1] = '<span class="example-letter">' .. label .. '.</span>'
  else
    out[#out + 1] = '<div class="example"' .. idattr .. '>'
    out[#out + 1] = '<span class="example-number">(' .. label .. ')</span>'
  end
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
      local words = g.txwords
      for i, w in ipairs(words) do
        local span = g.mbwords and math.max(#g.mbwords[i], 1) or 1
        row = row .. '<td' .. (span > 1 and (' colspan="' .. span .. '"') or '') .. a .. '>' .. esc(w) .. '</td>'
      end
    elseif t.marker == 'mb' or t.marker == 'ge' or t.marker == 'ps' then
      for _, w in ipairs(t.marker == 'mb' and g.mbwords or t.marker == 'ge' and g.gewords or g.pswords) do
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
  if tag and latex_switch_needed(tag) then return '{\\fwmdswitch{' .. tag:lower() .. '}' .. s .. '}' end
  return s
end

local function gloss_latex(g, id, kind)
  local lab = id and ('\\label{' .. id .. '}') or ''
  local o = {}
  if kind == 'member' then o[#o + 1] = '\\ex' .. lab else o[#o + 1] = '\\begin{exe}'; o[#o + 1] = '\\ex' .. lab end
  local function join(words, tag)
    local t = {}
    for _, w in ipairs(words) do for _, m in ipairs(w) do t[#t + 1] = latex_lang(tag, m) end end
    return table.concat(t, ' ')
  end
  local gll_done = false
  for _, t in ipairs(g.tiers) do
    local tag = tier_tag(t)
    if t.marker == 'tx' then
      o[#o + 1] = latex_lang(tag, t.text) .. '\\\\'
    elseif t.marker == 'ps' then
      o[#o + 1] = '\\\\ ' .. join(g.pswords, tag)
    elseif t.marker == 'mb' then
      o[#o + 1] = '\\gll ' .. join(g.mbwords, tag) .. '\\\\'
      gll_done = true
    elseif t.marker == 'ge' then
      o[#o + 1] = join(g.gewords, tag) .. '\\\\'
    elseif t.marker == 'ft' then
      o[#o + 1] = (gll_done and '\\trans ' or '') .. latex_lang(tag, t.text)
    elseif t.marker == 'lt' then
      o[#o + 1] = '\\\\ ' .. latex_lang(tag, t.text)
    else
      o[#o + 1] = '\\\\ \\textit{' .. latex_lang(tag, t.text) .. '}'
    end
  end
  if kind ~= 'member' then o[#o + 1] = '\\end{exe}' end
  return table.concat(o, '\n')
end

local gloss_numbers = {} -- id -> label ("2" for an example, "2b" for a member)
local gloss_counter = 0
local seen_ids = {}

local function letter(i) -- 1 -> a, 26 -> z, 27 -> aa
  local s = ''
  while i > 0 do
    local r = (i - 1) % 26
    s = string.char(97 + r) .. s
    i = (i - r - 1) // 26
  end
  return s
end

local function register_id(id, label, line)
  if id == '' then return end
  if seen_ids[id] then
    report('error', 'fwmd.gloss.duplicate-id', line, 'duplicate id ' .. id)
  end
  seen_ids[id] = true
  if label then gloss_numbers[id] = label end
end

-- Pass 1 (numbering). Parses every gloss once, reports its problems, and marks each block:
-- fwmd-label on a valid gloss (the number it takes), fwmd-bad on an invalid one (no number),
-- fwmd-member on a member of an .example group, fwmd-num on a group that has a number.
local function number_div(d)
  if not has_class(d, 'example') then return nil end
  local line = pos_of(d) or 1
  local members = {}
  for i, b in ipairs(d.content) do
    if b.t == 'CodeBlock' and has_class(b, 'gloss') then
      members[#members + 1] = { idx = i, g = parse_gloss(b.text, pos_of(b) or 1) }
    end
  end
  if #members == 0 then
    report('error', 'fwmd.example.empty', line, 'an .example group has no gloss block')
    return nil
  end
  local nvalid = 0
  for _, m in ipairs(members) do if m.g then nvalid = nvalid + 1 end end
  local num
  if nvalid > 0 then
    gloss_counter = gloss_counter + 1
    num = gloss_counter
    d.attributes['fwmd-num'] = tostring(num)
  end
  register_id(d.identifier, num and tostring(num) or nil, line)
  local k = 0
  for _, m in ipairs(members) do
    local b = d.content[m.idx]
    b.attributes['fwmd-member'] = '1'
    if m.g then
      k = k + 1
      b.attributes['fwmd-letter'] = letter(k)
      b.attributes['fwmd-label'] = tostring(num) .. letter(k)
      register_id(b.identifier, b.attributes['fwmd-label'], pos_of(b) or 1)
    else
      b.attributes['fwmd-bad'] = '1'
      register_id(b.identifier, nil, pos_of(b) or 1)
    end
    d.content[m.idx] = b
  end
  return d
end

local function number_codeblock(cb)
  if not has_class(cb, 'gloss') or cb.attributes['fwmd-member'] then return nil end
  local line = pos_of(cb) or 1
  local g = parse_gloss(cb.text, line)
  if g then
    gloss_counter = gloss_counter + 1
    cb.attributes['fwmd-label'] = tostring(gloss_counter)
    register_id(cb.identifier, tostring(gloss_counter), line)
  else
    cb.attributes['fwmd-bad'] = '1'
    register_id(cb.identifier, nil, line)
  end
  return cb
end

-- Pass 2 (rendering) of a gloss block marked by pass 1.
local function on_codeblock(el)
  if not has_class(el, 'gloss') then el.attributes['data-pos'] = nil; return nil end
  local ext = ext_attrs(el)
  el.attributes['data-pos'] = nil
  local label = el.attributes['fwmd-label']
  local member = el.attributes['fwmd-member'] ~= nil
  local letter_ = el.attributes['fwmd-letter']
  local g = label and parse_gloss(el.text, 1) or nil
  if not g then
    return pandoc.RawBlock('html', '<pre class="gloss-invalid"' ..
      (el.identifier ~= '' and (' id="' .. esc(el.identifier) .. '"') or '') .. ext .. '><code>' ..
      esc(el.text) .. '</code></pre>')
  end
  local id = el.identifier ~= '' and el.identifier or nil
  local kind = member and 'member' or 'top'
  if is_latex() then
    uses_gb4e = true
    return pandoc.RawBlock('latex', gloss_latex(g, id, kind))
  elseif FORMAT:match('html') or FORMAT:match('epub') then
    return pandoc.RawBlock('html', gloss_html(g, id, member and letter_ or label, kind, ext))
  else
    local lines = {}
    for _, t in ipairs(g.tiers) do lines[#lines + 1] = { pandoc.Str(t.text) } end
    return pandoc.Div({ pandoc.Para({ pandoc.Str('(' .. label .. ')') }), pandoc.LineBlock(lines) },
      pandoc.Attr(id or '', { member and 'example-member' or 'example' }))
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
  if text:match('^%(%d+%l*%)$') then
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

-- Packages the generated LaTeX needs. gb4e is for the examples, fontspec for the font switches;
-- both need xelatex or lualatex. The output is not compiled by the test suite (see spec, L2-9).
local function latex_header()
  local lines = {}
  if uses_gb4e then lines[#lines + 1] = '\\usepackage{gb4e}' end
  local tags = {}
  for tag, font in pairs(latex_fonts) do if font then tags[#tags + 1] = tag end end
  table.sort(tags)
  if next(latex_fonts) then
    lines[#lines + 1] = '\\usepackage{fontspec}'
    lines[#lines + 1] = '\\providecommand{\\fwmdswitch}[1]{\\ifcsname fwmdfont@#1\\endcsname\\csname fwmdfont@#1\\endcsname\\fi}'
  end
  for _, tag in ipairs(tags) do
    lines[#lines + 1] = '\\expandafter\\newfontfamily\\csname fwmdfont@' .. tag .. '\\endcsname{' .. latex_fonts[tag] .. '}'
  end
  if #lines == 0 then return nil end
  return pandoc.RawBlock('latex', table.concat(lines, '\n'))
end

function Pandoc(doc)
  check_mode = doc.meta['fwmd-check'] ~= nil and stringify(doc.meta['fwmd-check']) == 'true'
  read_meta(doc.meta)

  -- pass 1: parse and number the gloss examples in document order, collect ids, report problems
  doc = doc:walk({ traverse = 'topdown', Div = number_div, CodeBlock = number_codeblock })

  -- pass 2: render. Quiet, because pass 1 already reported; spans, divs and links report here.
  quiet = false
  local rendering = {
    traverse = 'topdown',
    Span = on_span,
    Div = on_div,
    CodeBlock = function(cb)
      quiet = true
      local r = on_codeblock(cb)
      quiet = false
      return r
    end,
    Link = function(el)
      local line = pos_of(el) or 1
      on_link_l3(el)
      return on_link(el, line)
    end,
  }
  local out = doc:walk(rendering)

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
    local h = latex_header()
    if h then list[#list + 1] = h end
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
