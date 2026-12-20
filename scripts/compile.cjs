// Compile ThiqaPay against the real @fhevm/solidity library.
// Writes build/ThiqaPay.json with ABI and bytecode for deploy.
// No private key is read here. Deploy signing stays with the builder.
const fs = require("fs");
const path = require("path");
const solc = require("solc");

const root = path.join(__dirname, "..");
const sourcePath = path.join(root, "contracts", "ThiqaPay.sol");
const source = fs.readFileSync(sourcePath, "utf8");

function findImports(importPath) {
  const candidates = [
    path.join(root, "node_modules", importPath),
    path.join(root, importPath)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { contents: fs.readFileSync(candidate, "utf8") };
    }
  }
  return { error: "Import not found: " + importPath };
}

const input = {
  language: "Solidity",
  sources: { "contracts/ThiqaPay.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } }
  }
};

const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
const errors = (output.errors || []).filter((e) => e.severity === "error");
for (const item of output.errors || []) {
  console.log(item.severity + ": " + item.formattedMessage.trim());
}
if (errors.length) process.exit(1);

const contract = output.contracts["contracts/ThiqaPay.sol"].ThiqaPay;
fs.mkdirSync(path.join(root, "build"), { recursive: true });
fs.writeFileSync(
  path.join(root, "build", "ThiqaPay.json"),
  JSON.stringify({ abi: contract.abi, bytecode: "0x" + contract.evm.bytecode.object }, null, 2)
);
console.log("COMPILE_OK ThiqaPay bytecode bytes=" + (contract.evm.bytecode.object.length / 2));
