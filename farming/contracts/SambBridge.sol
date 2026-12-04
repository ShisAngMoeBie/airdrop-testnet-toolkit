// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface ISmuseToken {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// @notice Lock-and-release bridge for SMUSE (deployed token has owner-only mint, no burn).
/// bridgeOut locks SMUSE in this contract; bridgeIn (onlyOwner = relayer wallet)
/// pays out from a reserve the token owner pre-minted to this contract.
contract SambBridge {
    address public token;
    address public owner;
    uint256 public nonce;
    mapping(bytes32 => bool) public processed;
    event BridgeOut(address indexed from, uint256 amount, uint256 destChainId, address recipient, uint256 nonce);
    event BridgeIn(address indexed recipient, uint256 amount, bytes32 srcTxHash);

    constructor(address _token) {
        token = _token;
        owner = msg.sender;
    }

    function bridgeOut(uint256 amount, uint256 destChainId, address recipient) external {
        require(amount > 0, "ZERO_AMOUNT");
        require(recipient != address(0), "ZERO_RECIPIENT");
        require(ISmuseToken(token).transferFrom(msg.sender, address(this), amount), "LOCK_FAILED");
        emit BridgeOut(msg.sender, amount, destChainId, recipient, nonce);
        nonce += 1;
    }

    function bridgeIn(uint256 amount, address recipient, bytes32 srcTxHash) external {
        require(msg.sender == owner, "ONLY_OWNER");
        require(!processed[srcTxHash], "ALREADY_PROCESSED");
        require(ISmuseToken(token).balanceOf(address(this)) >= amount, "INSUFFICIENT_RESERVE");
        processed[srcTxHash] = true;
        require(ISmuseToken(token).transfer(recipient, amount), "RELEASE_FAILED");
        emit BridgeIn(recipient, amount, srcTxHash);
    }
}
