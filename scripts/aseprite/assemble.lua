-- Aseprite batch script: builds or updates desk-scene.aseprite from a JSON job file.
-- Invoked via: aseprite -b --script-param job=/path/to/job.json --script scripts/aseprite/assemble.lua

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

local BLEND_MAP = {
  normal = BlendMode.NORMAL,
  multiply = BlendMode.MULTIPLY,
  addition = BlendMode.ADDITION,
  screen = BlendMode.SCREEN,
  soft_light = BlendMode.SOFT_LIGHT,
  overlay = BlendMode.OVERLAY,
}

local function indexLayers(layers, prefix, map)
  for _, layer in ipairs(layers) do
    local p = prefix == "" and layer.name or (prefix .. "/" .. layer.name)
    map[p] = layer
    if layer.isGroup then
      indexLayers(layer.layers, p, map)
    end
  end
end

local function loadLayerImage(filePath)
  local img = Image{ fromFile = filePath }
  if not img then
    error("Failed to load layer image: " .. tostring(filePath))
  end
  return img
end

if job.layerPath and job.layerPath ~= "" then
  local sprite = app.open(job.outputPath)
  if not sprite then
    error("Failed to open existing sprite for targeted update: " .. tostring(job.outputPath))
  end
  local layerMap = {}
  indexLayers(sprite.layers, "", layerMap)
  local target = layerMap[job.layerPath]
  if not target then
    error("Layer path not found in sprite: " .. tostring(job.layerPath))
  end
  if target.isGroup then
    error("Cannot replace image on group layer: " .. tostring(job.layerPath))
  end
  local img = loadLayerImage(job.layerFile)
  app.transaction(function()
    if target:cel(1) then
      sprite:deleteCel(target, 1)
    end
    sprite:newCel(target, 1, img, Point(0, 0))
    if job.blendMode then
      target.blendMode = BLEND_MAP[job.blendMode] or BlendMode.NORMAL
    end
    if job.opacity ~= nil then
      target.opacity = job.opacity
    end
  end)
  sprite:saveAs(job.outputPath)
  sprite:close()
  return
end

local sprite = Sprite(job.width, job.height, ColorMode.RGB)
local defaultLayer = sprite.layers[1]

local function buildNodes(nodes, parent)
  for i, node in ipairs(nodes) do
    if node.type == "group" then
      local grp = sprite:newGroup()
      grp.name = node.name
      if parent then
        grp.parent = parent
      end
      grp.stackIndex = i
      if node.visibleByDefault ~= nil then
        grp.isVisible = node.visibleByDefault
      else
        grp.isVisible = true
      end
      if node.children then
        buildNodes(node.children, grp)
      end
    else
      local lyr = sprite:newLayer()
      lyr.name = node.name
      if parent then
        lyr.parent = parent
      end
      lyr.stackIndex = i
      local img = loadLayerImage(node.file)
      sprite:newCel(lyr, 1, img, Point(0, 0))
      lyr.blendMode = BLEND_MAP[node.blendMode or "normal"] or BlendMode.NORMAL
      lyr.opacity = node.opacity ~= nil and node.opacity or 255
      if node.visibleByDefault ~= nil then
        lyr.isVisible = node.visibleByDefault
      else
        lyr.isVisible = true
      end
    end
  end
end

buildNodes(job.layers, nil)

if defaultLayer and #sprite.layers > 1 then
  sprite:deleteLayer(defaultLayer)
end

sprite:saveAs(job.outputPath)
sprite:close()
