// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { ethers, ignition, upgrades } from "hardhat";
import { AbiCoder } from "ethers";
import { expect } from "chai";
import { genKeypair } from "maci-crypto";
import {
  NullifierStorageDeployerModule,
  ZetoLockableLibModule,
} from "../ignition/modules/lib/deps";

const PROOF_TYPES = [
  "uint256",
  "tuple(uint256[2] pA,uint256[2][2] pB,uint256[2] pC)",
  "uint256[]",
];
const ZERO_PROOF = [
  [0, 0],
  [
    [0, 0],
    [0, 0],
  ],
  [0, 0],
];

// The harness proof: the Zeto_AnonNullifier `(root, proof)` encoding followed
// by the clawback nullifiers. The mock verifier ignores the proof points.
function proof(root: bigint, clawbackNullifiers: bigint[]) {
  return AbiCoder.defaultAbiCoder().encode(PROOF_TYPES, [
    root,
    ZERO_PROOF,
    clawbackNullifiers,
  ]);
}

// The harness withdraw proof: the transfer encoding with a second array after
// it, which alone holds the clawback nullifiers. `transferSlot` fills the
// array a transfer proof holds them in.
function withdrawProof(
  root: bigint,
  clawbackNullifiers: bigint[],
  transferSlot: bigint[] = [],
) {
  return AbiCoder.defaultAbiCoder().encode(
    [...PROOF_TYPES, "uint256[]"],
    [root, ZERO_PROOF, transferSlot, clawbackNullifiers],
  );
}

// The ERC-7201 slot of zeto.storage.ZetoFungibleClawbackNullifier. The
// authority key array is the first field of the layout, so this slot holds
// the number of registered clawback authority keys.
const STORAGE_SLOT =
  BigInt(
    ethers.keccak256(
      AbiCoder.defaultAbiCoder().encode(
        ["uint256"],
        [
          BigInt(
            ethers.keccak256(
              ethers.toUtf8Bytes("zeto.storage.ZetoFungibleClawbackNullifier"),
            ),
          ) - 1n,
        ],
      ),
    ),
  ) & ~0xffn;

function newKey(): [bigint, bigint] {
  const { pubKey } = genKeypair();
  return [pubKey[0], pubKey[1]];
}

describe("ZetoFungibleClawbackNullifier", function () {
  let libraries: Record<string, string>;
  let owner: any;
  let other: any;
  let verifier: any;
  let erc20: any;
  let zeto: any;
  let root: bigint;
  // Each test spends fresh nullifiers, so no test depends on another's state.
  let next = 1000n;
  const fresh = () => next++;

  before(async function () {
    [owner, other] = await ethers.getSigners();
    const { zetoLockableLib } = await ignition.deploy(ZetoLockableLibModule);
    const { nullifierStorageDeployer } = await ignition.deploy(
      NullifierStorageDeployerModule,
    );
    libraries = {
      ZetoLockableLib: zetoLockableLib.target as string,
      NullifierStorageDeployer: nullifierStorageDeployer.target as string,
    };
  });

  beforeEach(async function () {
    verifier = await (await ethers.getContractFactory("MockVerifier")).deploy();
    const v = verifier.target;
    zeto = await upgrades.deployProxy(
      await ethers.getContractFactory("ZetoFungibleClawbackNullifierHarness", {
        libraries,
      }),
      [
        "Clawback",
        "CLB",
        owner.address,
        {
          verifier: v,
          depositVerifier: v,
          withdrawVerifier: v,
          lockVerifier: v,
          burnVerifier: v,
          batchVerifier: v,
          batchWithdrawVerifier: v,
          batchLockVerifier: v,
          batchBurnVerifier: v,
          forcedTransferVerifier: v,
        },
      ],
      {
        kind: "uups",
        initializer: "initialize",
        unsafeAllow: ["delegatecall", "external-library-linking"],
      } as any,
    );
    await zeto.waitForDeployment();

    erc20 = await (
      await ethers.getContractFactory("ReentrantWithdrawERC20")
    ).deploy();
    await (await zeto.setERC20(erc20.target)).wait();
    await (await erc20.mint(zeto.target, 1000)).wait();

    await (await zeto.mint([fresh()], "0x")).wait();
    root = await zeto.getRoot();
  });

  async function transfer(clawbackNullifiers: bigint[]) {
    return zeto.transfer(
      [fresh(), fresh()],
      [fresh(), 0n],
      proof(root, clawbackNullifiers),
      "0x",
    );
  }

  describe("clawback authority", function () {
    it("sets the clawback authority once, under ID 1", async function () {
      const [key1, key2] = [newKey(), newKey()];
      await expect(zeto.setClawbackAuthority(key1))
        .to.emit(zeto, "ClawbackAuthorityUpdated")
        .withArgs(key1, 1n);
      await expect(
        zeto.setClawbackAuthority(key2),
      ).to.be.revertedWithCustomError(zeto, "ClawbackAuthorityAlreadySet");
      expect(
        BigInt(await ethers.provider.getStorage(zeto.target, STORAGE_SLOT)),
      ).to.equal(1n);
    });

    it("rejects a non-owner and an unusable key", async function () {
      await expect(zeto.connect(other).setClawbackAuthority(newKey()))
        .to.be.revertedWithCustomError(zeto, "OwnableUnauthorizedAccount")
        .withArgs(other.address);
      await expect(zeto.setClawbackAuthority([0n, 1n]))
        .to.be.revertedWithCustomError(zeto, "InvalidBabyJubKey")
        .withArgs(0n, 1n);

      // Neither attempt used up the single set.
      const key = newKey();
      await expect(zeto.setClawbackAuthority(key))
        .to.emit(zeto, "ClawbackAuthorityUpdated")
        .withArgs(key, 1n);
    });
  });

  describe("transfer", function () {
    it("records each clawback nullifier and skips zero slots", async function () {
      const n = fresh();
      const ownerNullifier = fresh();
      expect(await zeto.isSpent(ownerNullifier, n)).to.be.false;

      await (
        await zeto.transfer(
          [ownerNullifier, 0n],
          [fresh(), 0n],
          proof(root, [0n, n, 0n]),
          "0x",
        )
      ).wait();

      expect(await zeto.clawbackNullifierSpent(n)).to.be.true;
      expect(await zeto.clawbackNullifierSpent(0n)).to.be.false;
      expect(await zeto.ownerNullifierSpent(ownerNullifier)).to.be.true;
      expect(await zeto.isSpent(fresh(), n)).to.be.true;
      expect(await zeto.isSpent(ownerNullifier, fresh())).to.be.true;
    });

    it("rejects a clawback nullifier already recorded", async function () {
      const n = fresh();
      await (await transfer([n, 0n])).wait();

      // Fresh owner nullifiers, so only the clawback nullifier can collide.
      await expect(transfer([n, 0n]))
        .to.be.revertedWithCustomError(zeto, "ClawbackNullifierAlreadySpent")
        .withArgs(n);
    });

    it("rejects a clawback nullifier repeated within one call", async function () {
      const n = fresh();
      await expect(transfer([n, n]))
        .to.be.revertedWithCustomError(zeto, "ClawbackNullifierAlreadySpent")
        .withArgs(n);
      expect(await zeto.clawbackNullifierSpent(n)).to.be.false;
    });

    it("rolls the records back when the proof fails", async function () {
      const n = fresh();
      const args = [[fresh(), 0n], [fresh(), 0n], proof(root, [n, 0n]), "0x"];
      await (await verifier.setResult(false)).wait();
      await expect(zeto.transfer(...args)).to.be.revertedWithCustomError(
        zeto,
        "InvalidProof",
      );
      expect(await zeto.clawbackNullifierSpent(n)).to.be.false;

      // The same call succeeds once the proof verifies.
      await (await verifier.setResult(true)).wait();
      await (await zeto.transfer(...args)).wait();
      expect(await zeto.clawbackNullifierSpent(n)).to.be.true;
    });

    it("leaves clawback state untouched through constructPublicSignalsAndVerifyProof", async function () {
      const n = fresh();
      const args = [[fresh(), 0n], [fresh(), 0n], proof(root, [n, 0n])];
      await (
        await zeto.constructPublicSignalsAndVerifyProof(...args, false)
      ).wait();
      expect(await zeto.clawbackNullifierSpent(n)).to.be.false;

      // The verified proof is still spendable through transfer.
      await (await zeto.transfer(...args, "0x")).wait();
      expect(await zeto.clawbackNullifierSpent(n)).to.be.true;
    });
  });

  describe("withdraw", function () {
    it("records the clawback nullifiers and rolls them back on a failed proof", async function () {
      const n = fresh();
      const args = [10, [fresh(), 0n], 0n, withdrawProof(root, [n, 0n]), "0x"];
      await (await verifier.setResult(false)).wait();
      await expect(zeto.withdraw(...args)).to.be.revertedWithCustomError(
        zeto,
        "InvalidProof",
      );
      expect(await zeto.clawbackNullifierSpent(n)).to.be.false;

      await (await verifier.setResult(true)).wait();
      await (await zeto.withdraw(...args)).wait();
      expect(await zeto.clawbackNullifierSpent(n)).to.be.true;
    });

    it("records the withdraw hook's clawback nullifiers, not the transfer hook's", async function () {
      const [n, decoy] = [fresh(), fresh()];
      await (
        await zeto.withdraw(
          10,
          [fresh(), 0n],
          0n,
          withdrawProof(root, [n, 0n], [decoy, 0n]),
          "0x",
        )
      ).wait();
      expect(await zeto.clawbackNullifierSpent(n)).to.be.true;
      expect(await zeto.clawbackNullifierSpent(decoy)).to.be.false;
    });

    it("a reentrant ERC-20 callback replaying the proof pays out once", async function () {
      const n = fresh();
      const ownerNullifiers = [fresh(), 0n];
      const args = [
        100,
        ownerNullifiers,
        0n,
        withdrawProof(root, [n, 0n]),
        "0x",
      ];
      await (
        await erc20.arm(
          zeto.target,
          zeto.interface.encodeFunctionData("withdraw", args),
        )
      ).wait();

      const poolBefore = await erc20.balanceOf(zeto.target);
      await (await zeto.withdraw(...args)).wait();
      expect(await erc20.reentered()).to.be.true;
      expect(await erc20.reentrySucceeded()).to.be.false;
      expect(poolBefore - (await erc20.balanceOf(zeto.target))).to.equal(100n);

      // The ERC-20 discards the nested call's revert data. Replaying the same
      // call, with both nullifier families now recorded, shows that the
      // clawback nullifier check runs before the base withdraw, which holds
      // the reentrancy guard and the owner nullifier check.
      expect(await zeto.ownerNullifierSpent(ownerNullifiers[0])).to.be.true;
      await expect(zeto.withdraw(...args))
        .to.be.revertedWithCustomError(zeto, "ClawbackNullifierAlreadySpent")
        .withArgs(n);
    });
  });

  describe("locking", function () {
    it("createLock reverts LockingNotSupported", async function () {
      const createArgs = AbiCoder.defaultAbiCoder().encode(
        [
          "tuple(bytes32 txId,uint256[] inputs,uint256[] outputs,uint256[] lockedOutputs,bytes proof)",
        ],
        [[ethers.ZeroHash, [fresh()], [fresh()], [fresh()], proof(root, [])]],
      );
      await expect(
        zeto.createLock(createArgs, ethers.ZeroHash, ethers.ZeroHash, "0x"),
      ).to.be.revertedWithCustomError(zeto, "LockingNotSupported");
    });

    it("the locked-transfer hook reverts LockingNotSupported", async function () {
      await expect(
        zeto.transferLocked([fresh()], proof(root, [])),
      ).to.be.revertedWithCustomError(zeto, "LockingNotSupported");
    });
  });

  it("stores its state at the ERC-7201 slot of zeto.storage.ZetoFungibleClawbackNullifier", async function () {
    const read = async (s: bigint) =>
      BigInt(await ethers.provider.getStorage(zeto.target, s));

    expect(await read(STORAGE_SLOT)).to.equal(0n);
    await (await zeto.setClawbackAuthority(newKey())).wait();
    expect(await read(STORAGE_SLOT)).to.equal(1n);

    // The key set takes three slots (keys, ids, retired), so the spent
    // mapping is at slot + 3.
    const n = fresh();
    const entry = BigInt(
      ethers.keccak256(
        AbiCoder.defaultAbiCoder().encode(
          ["uint256", "uint256"],
          [n, STORAGE_SLOT + 3n],
        ),
      ),
    );
    expect(await read(entry)).to.equal(0n);
    await (await transfer([n, 0n])).wait();
    expect(await read(entry)).to.equal(1n);
  });
});
