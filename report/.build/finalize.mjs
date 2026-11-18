import path from "node:path";
import { pathToFileURL } from "node:url";
const skill = "C:/Users/kaze/.codex/plugins/cache/openai-primary-runtime/presentations/26.1117.11355/skills/presentations";
const { finalizePresentation } = await import(pathToFileURL(path.join(skill,"container_tools/artifact_tool_utils.mjs")).href);
const root = "D:/AITools/sokoban-web/report";
const result = await finalizePresentation({
  workspaceDir: root,
  candidatePath: path.join(root,".build/candidate.pptx"),
  finalPath: path.join(root,"output/推箱子_多搜索策略_课程汇报_终稿.pptx"),
  pythonExecutable: process.env.RUNTIME_PYTHON,
  integrityValidatorPath: path.join(skill,"container_tools/inspect_presentation_package_integrity.py"),
  layoutValidatorPath: path.join(skill,"container_tools/inspect_presentation_layout_geometry.py"),
  layoutArgs: ["--expected-slide-size-emu","12192000,6858000","--validate-heading-fit",
    ...[3,4,5,8,9,10,11].flatMap(number=>["--require-native-table-slide",String(number)])],
  explicitTotalSlideCount: 15,
  requiredNativeTableOwnerSlides: [3,4,5,8,9,10,11],
  requiredNativeChartOwnerSlides: [12],
  materializeLiteralChartWorkbooks: true,
  fontPolicy: {basis:"design",families:["Microsoft YaHei"]},
  verifyArtifactToolImport: true,
  receiptPath: path.join(root,".build/validation.json"),
});
console.log(JSON.stringify(result));
