-- Aseprite batch script: exports flattened rest and animation pose PNGs per scene preset.
-- Invoked via: aseprite -b --script-param job=/path/to/job.json --script scripts/aseprite/export.lua

local jobPath = app.params["job"]
if not jobPath or jobPath == "" then
  error("Missing required --script-param job=<path>")
end

local f = io.open(jobPath, "r")
if not f then
  error("Failed to open job file: " .. jobPath)
end
local raw = f:read("*a")
f:close()

local job = json.decode(raw)

local sprite = app.open(job.asepritePath)
if not sprite then
  error("Failed to open sprite: " .. tostring(job.asepritePath))
end

local layerMap = {}
local allPaths = {}

local function indexLayers(layers, prefix)
  for _, layer in ipairs(layers) do
    local p = prefix == "" and layer.name or (prefix .. "/" .. layer.name)
    layerMap[p] = layer
    table.insert(allPaths, p)
    if layer.isGroup then
      indexLayers(layer.layers, p)
    end
  end
end

indexLayers(sprite.layers, "")

local function enableWithAncestors(vis, layerPath)
  if not layerMap[layerPath] then
    error("Unknown layer path in export job: " .. tostring(layerPath))
  end
  vis[layerPath] = true
  -- Enable all ancestor groups so visible leaf layers actually render
  local parts = {}
  for part in string.gmatch(layerPath, "[^/]+") do
    table.insert(parts, part)
  end
  local acc = ""
  for i = 1, #parts - 1 do
    acc = acc == "" and parts[i] or (acc .. "/" .. parts[i])
    vis[acc] = true
  end
  -- If layerPath is a group, also enable its direct/nested children unless hidden later
  local node = layerMap[layerPath]
  if node.isGroup then
    local prefix = layerPath .. "/"
    for _, p in ipairs(allPaths) do
      if string.sub(p, 1, #prefix) == prefix then
        vis[p] = true
      end
    end
  end
end

local function disableWithDescendants(vis, layerPath)
  if not layerMap[layerPath] then
    error("Unknown layer path in export job: " .. tostring(layerPath))
  end
  vis[layerPath] = false
  local node = layerMap[layerPath]
  if node.isGroup then
    local prefix = layerPath .. "/"
    for _, p in ipairs(allPaths) do
      if string.sub(p, 1, #prefix) == prefix then
        vis[p] = false
      end
    end
  end
end

local function applyVisibility(vis)
  for _, p in ipairs(allPaths) do
    layerMap[p].isVisible = (vis[p] == true)
  end
end

for _, scene in ipairs(job.scenes) do
  local baseVis = {}
  for _, p in ipairs(allPaths) do
    baseVis[p] = false
  end
  for _, p in ipairs(scene.show or {}) do
    enableWithAncestors(baseVis, p)
  end
  for _, p in ipairs(scene.hide or {}) do
    disableWithDescendants(baseVis, p)
  end

  applyVisibility(baseVis)
  sprite:saveCopyAs(scene.restOutPath)

  for _, pose in ipairs(scene.poses or {}) do
    local poseVis = {}
    for k, v in pairs(baseVis) do
      poseVis[k] = v
    end
    for _, p in ipairs(pose.hide or {}) do
      disableWithDescendants(poseVis, p)
    end
    for _, p in ipairs(pose.show or {}) do
      enableWithAncestors(poseVis, p)
    end
    applyVisibility(poseVis)
    sprite:saveCopyAs(pose.outPath)
  end
end

sprite:close()
