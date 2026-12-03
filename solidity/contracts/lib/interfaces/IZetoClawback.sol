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

/// @title The clawback surface of a Zeto token whose notes a clawback authority can seize
/// @dev Every spend of a note publishes two nullifiers: the owner nullifier,
///   which only the owner can derive, and the clawback nullifier, which both
///   the owner and the clawback authority can derive. A note is spent once
///   either is recorded.
interface IZetoClawback {
    /// @dev Thrown by {setClawbackAuthority} once a clawback authority is set.
    error ClawbackAuthorityAlreadySet();

    /// @dev Thrown when a call carries a clawback nullifier that is already
    ///   recorded, including one repeated within the same call.
    error ClawbackNullifierAlreadySpent(uint256 nullifier);

    /// @dev Thrown by `createLock`. The token has no locked-transfer circuit,
    ///   so no lock could ever be settled. With no lock in existence, the
    ///   other lock entry points revert with `LockNotActive`.
    error LockingNotSupported();

    /// @dev Emitted when `newKey` becomes the current clawback authority key.
    /// @param newKey The clawback authority public key now in force.
    /// @param keyId The ID `newKey` is registered under.
    event ClawbackAuthorityUpdated(uint256[2] newKey, uint256 keyId);

    /// @dev Registers `newKey` as the clawback authority key. Can be called
    ///   once. Reverts with `InvalidBabyJubKey` for a key no proof could use,
    ///   and with {ClawbackAuthorityAlreadySet} on any later call.
    ///
    ///   Emits a {ClawbackAuthorityUpdated} event.
    /// @param newKey The clawback authority BabyJubJub public key.
    function setClawbackAuthority(uint256[2] memory newKey) external;

    /// @dev Checks whether the clawback nullifier `n` is recorded.
    /// @param n The clawback nullifier.
    /// @return True if `n` is recorded; false otherwise.
    function clawbackNullifierSpent(uint256 n) external view returns (bool);

    /// @dev Checks whether the owner nullifier `n` is recorded.
    /// @param n The owner nullifier.
    /// @return True if `n` is recorded; false otherwise.
    function ownerNullifierSpent(uint256 n) external view returns (bool);

    /// @dev Checks whether a note is spent, given both of its nullifiers.
    /// @param ownerN The note's owner nullifier.
    /// @param clawbackN The note's clawback nullifier.
    /// @return True if either nullifier is recorded; false otherwise.
    function isSpent(
        uint256 ownerN,
        uint256 clawbackN
    ) external view returns (bool);
}
