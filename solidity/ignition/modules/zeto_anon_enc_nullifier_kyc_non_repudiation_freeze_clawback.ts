import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import {
  SmtLibModule,
  NullifierStorageDeployerModule,
  ZetoLockableLibModule,
} from "./lib/deps";

const VerifierModule = buildModule(
  "Groth16Verifier_AnonEncNullifierKycNonRepudiationEnforced",
  (m) => {
    const verifier = m.contract(
      "Groth16Verifier_AnonEncNullifierKycNonRepudiationEnforced",
      [],
    );
    return { verifier };
  },
);

const DepositVerifierModule = buildModule(
  "Groth16Verifier_DepositKycNonRepudiationEnforced",
  (m) => {
    const verifier = m.contract(
      "Groth16Verifier_DepositKycNonRepudiationEnforced",
      [],
    );
    return { verifier };
  },
);

const WithdrawVerifierModule = buildModule(
  "Groth16Verifier_WithdrawNullifierKycEnforced",
  (m) => {
    const verifier = m.contract(
      "Groth16Verifier_WithdrawNullifierKycEnforced",
      [],
    );
    return { verifier };
  },
);

const ForcedTransferVerifierModule = buildModule(
  "Groth16Verifier_ForcedTransferNullifierKycEnforced",
  (m) => {
    const verifier = m.contract(
      "Groth16Verifier_ForcedTransferNullifierKycEnforced",
      [],
    );
    return { verifier };
  },
);

const CodecModule = buildModule("KycNonRepudiationFreezeClawbackCodec", (m) => {
  const codec = m.library("KycNonRepudiationFreezeClawbackCodec");
  return { codec };
});

// Non-batch only
export default buildModule(
  "Zeto_AnonEncNullifierKycNonRepudiationFreezeClawback",
  (m) => {
    const { smtLib, poseidon2, poseidon3 } = m.useModule(SmtLibModule);
    const { nullifierStorageDeployer } = m.useModule(
      NullifierStorageDeployerModule,
    );
    const { zetoLockableLib } = m.useModule(ZetoLockableLibModule);
    const { verifier } = m.useModule(VerifierModule);
    const { verifier: depositVerifier } = m.useModule(DepositVerifierModule);
    const { verifier: withdrawVerifier } = m.useModule(WithdrawVerifierModule);
    const { verifier: forcedTransferVerifier } = m.useModule(
      ForcedTransferVerifierModule,
    );
    const { codec } = m.useModule(CodecModule);
    return {
      verifier,
      depositVerifier,
      withdrawVerifier,
      forcedTransferVerifier,
      codec,
      smtLib,
      poseidon2,
      poseidon3,
      nullifierStorageDeployer,
      zetoLockableLib,
    };
  },
);
