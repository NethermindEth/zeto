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
pragma solidity ^0.8.27;

import {AuthorityKeys} from "./authority_keys.sol";
import {IZetoClawback} from "./interfaces/IZetoClawback.sol";
import {IZetoLockableCapability} from "./interfaces/IZetoLockableCapability.sol";
import {IZetoNullifierStorageView} from "./interfaces/IZetoNullifierStorageView.sol";
import {ZetoCommonStorage} from "./zeto_common.sol";
import {ZetoFungibleNullifier} from "./zeto_fungible_nullifier.sol";

/// @title A feature implementation of clawback nullifier tracking for nullifier-based fungible Zeto tokens
/// @dev Records the clawback nullifier of every note that {transfer} and
///   {withdraw} spend, so that a note the owner has spent can no longer be
///   seized, and one already seized can no longer be spent.
///
///   Both overrides record the clawback nullifiers and then call `super`, so
///   a revert anywhere later in the call, including a failed proof, rolls
///   the records back. Nothing about a transaction outlives it in storage.
///   The derived token decodes the clawback nullifiers from the same proof
///   bytes it builds the public inputs from, through
///   {_clawbackNullifiersOfTransfer} and {_clawbackNullifiersOfWithdraw}.
abstract contract ZetoFungibleClawbackNullifier is
    ZetoFungibleNullifier,
    IZetoClawback
{
    using AuthorityKeys for AuthorityKeys.Set;

    /// @dev Set-once because the note commitments do not bind the clawback
    ///   key. A second key would let the owner derive a clawback nullifier the
    ///   authority never sees, so one note could be both spent and seized.
    function setClawbackAuthority(uint256[2] memory newKey) public onlyOwner {
        AuthorityKeys.Set storage keys = ZetoFungibleClawbackNullifierStorage
            .layout()
            .clawbackAuthorities;
        (uint256 currentId, ) = keys.current();
        if (currentId != 0) {
            revert ClawbackAuthorityAlreadySet();
        }
        uint256 keyId = keys.add(newKey);
        emit ClawbackAuthorityUpdated(newKey, keyId);
    }

    function clawbackNullifierSpent(uint256 n) public view returns (bool) {
        return ZetoFungibleClawbackNullifierStorage.layout().spent[n];
    }

    function ownerNullifierSpent(uint256 n) public view returns (bool) {
        return
            IZetoNullifierStorageView(
                address(ZetoCommonStorage.layout().utxoStorage)
            ).nullifierSpent(n);
    }

    function isSpent(
        uint256 ownerN,
        uint256 clawbackN
    ) external view returns (bool) {
        return ownerNullifierSpent(ownerN) || clawbackNullifierSpent(clawbackN);
    }

    function transfer(
        uint256[] calldata inputs,
        uint256[] calldata outputs,
        bytes calldata proof,
        bytes calldata data
    ) public virtual override {
        _spendClawbackNullifiers(_clawbackNullifiersOfTransfer(proof));
        super.transfer(inputs, outputs, proof, data);
    }

    /// @dev Carries no `nonReentrant` of its own: `super.withdraw` holds the
    ///   guard, and a second one here would revert every call. A reentrant
    ///   call replaying the proof reverts on its clawback nullifiers before
    ///   reaching that guard.
    function withdraw(
        uint256 amount,
        uint256[] calldata inputs,
        uint256 output,
        bytes calldata proof,
        bytes calldata data
    ) public virtual override {
        _spendClawbackNullifiers(_clawbackNullifiersOfWithdraw(proof));
        super.withdraw(amount, inputs, output, proof, data);
    }

    function _doLockTransition(
        IZetoLockableCapability.ZetoCreateLockArgs calldata
    ) internal virtual override {
        revert LockingNotSupported();
    }

    function _transferLocked(
        bytes32,
        uint256[] calldata,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata,
        bytes calldata
    ) internal virtual override {
        revert LockingNotSupported();
    }

    /// @dev Records each non-zero clawback nullifier in `nullifiers`. Zero
    ///   marks a disabled input slot and is skipped. Reverts with
    ///   {ClawbackNullifierAlreadySpent} for a nullifier already recorded,
    ///   which includes one that appears earlier in `nullifiers`.
    function _spendClawbackNullifiers(uint256[] memory nullifiers) internal {
        mapping(uint256 => bool)
            storage spent = ZetoFungibleClawbackNullifierStorage
                .layout()
                .spent;
        for (uint256 i = 0; i < nullifiers.length; ++i) {
            uint256 n = nullifiers[i];
            if (n == 0) {
                continue;
            }
            if (spent[n]) {
                revert ClawbackNullifierAlreadySpent(n);
            }
            spent[n] = true;
        }
    }

    /// @dev Returns the clawback nullifiers a {transfer} proof publishes, one
    ///   per input slot.
    function _clawbackNullifiersOfTransfer(
        bytes calldata proof
    ) internal view virtual returns (uint256[] memory);

    /// @dev Returns the clawback nullifiers a {withdraw} proof publishes, one
    ///   per input slot.
    function _clawbackNullifiersOfWithdraw(
        bytes calldata proof
    ) internal view virtual returns (uint256[] memory);
}

/// @dev ERC-7201 (`erc7201:zeto.storage.ZetoFungibleClawbackNullifier`).
library ZetoFungibleClawbackNullifierStorage {
    struct Layout {
        AuthorityKeys.Set clawbackAuthorities;
        mapping(uint256 nullifier => bool) spent;
    }

    // keccak256(abi.encode(uint256(keccak256("zeto.storage.ZetoFungibleClawbackNullifier")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant STORAGE_LOCATION =
        0xad504001f272cdc46716f7ab746e04450023cb41ca2d7c6620a3635a1bb58e00;

    function layout() internal pure returns (Layout storage $) {
        assembly {
            $.slot := STORAGE_LOCATION
        }
    }
}
