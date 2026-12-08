import fs from "node:fs";
import path from "node:path";
import { Keypair, Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";

const WALLETS_PATH = path.resolve(process.cwd(), ".devnet-wallets.json");
const DEVNET_RPC = "https://api.devnet.solana.com";

function loadOrCreate() {
  if (fs.existsSync(WALLETS_PATH)) {
    const raw = JSON.parse(fs.readFileSync(WALLETS_PATH, "utf8"));
    return {
      created: false,
      wallets: {
        operator: Keypair.fromSecretKey(Uint8Array.from(raw.operator)),
        kycUp: Keypair.fromSecretKey(Uint8Array.from(raw.kycUp)),
        kycDown: Keypair.fromSecretKey(Uint8Array.from(raw.kycDown)),
        nonKyc: Keypair.fromSecretKey(Uint8Array.from(raw.nonKyc)),
      },
    };
  }
  const wallets = {
    operator: Keypair.generate(),
    kycUp: Keypair.generate(),
    kycDown: Keypair.generate(),
    nonKyc: Keypair.generate(),
  };
  fs.writeFileSync(
    WALLETS_PATH,
    JSON.stringify(
      {
        operator: Array.from(wallets.operator.secretKey),
        kycUp: Array.from(wallets.kycUp.secretKey),
        kycDown: Array.from(wallets.kycDown.secretKey),
        nonKyc: Array.from(wallets.nonKyc.secretKey),
      },
      null,
      2
    ),
    "utf8"
  );
  return { created: true, wallets };
}

async function main() {
  const { created, wallets } = loadOrCreate();
  const conn = new Connection(DEVNET_RPC, "confirmed");
  const bal = await conn.getBalance(wallets.operator.publicKey);
  console.log(
    JSON.stringify(
      {
        created,
        walletsFile: WALLETS_PATH,
        operatorPubkey: wallets.operator.publicKey.toBase58(),
        operatorSol: bal / LAMPORTS_PER_SOL,
        kycUpPubkey: wallets.kycUp.publicKey.toBase58(),
        kycDownPubkey: wallets.kycDown.publicKey.toBase58(),
        nonKycPubkey: wallets.nonKyc.publicKey.toBase58(),
        faucetUrl: "https://faucet.solana.com/",
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
