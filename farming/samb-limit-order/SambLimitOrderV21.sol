// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title SambLimitOrderV2 — EIP-712 signed limit orders (1inch/Kyber style)
/// @notice Maker signs an order off-chain (gasless, no escrow). Takers fill on-chain,
/// partially or fully, at the maker's fixed rate. Orders carry an expiry and a
/// unique salt; makers can cancel on-chain by order hash. Designed for Polygon
/// mainnet with wPOL as the usual buy-side token, but works for any ERC-20 pair.
///
/// Patched revision (NFS :: NEED FOR SWEEP :: GhostBird audit pass, 2026-12-06):
///  - ABI, typehash and EIP-712 domain are UNCHANGED: orders signed by the
///    existing bot remain valid against this build (after redeploy).
///  - Token transfers tolerate tokens that return no value (USDT-style) and
///    reject non-contract tokens.
///  - DOMAIN_SEPARATOR is recomputed if block.chainid changes (fork replay guard).
///  - Signatures must be canonical (v in {27,28}, low-s).
///  - Reentrancy guard on fillOrder (defence in depth; state is also written first).
///  - remaining() reports 0 for cancelled or expired orders.
///  - Zero-amount orders are rejected.
///  Build credit: 🦞 claude.ai research · 🔬 zync · 🐉 dra69on · 👾 aoxy · 🦋 agnarez · ❤️‍🔥 0xindy · 🐇 0xfinu
///  NOTE: this is a new bytecode; it must be redeployed. The old address keeps the old behaviour.
interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

contract SambLimitOrderV2 {
    struct Order {
        address maker;
        address sellToken;   // token the maker sells
        address buyToken;    // token the maker wants (e.g. wPOL)
        uint256 sellAmount;  // total amount of sellToken offered
        uint256 buyAmount;   // total amount of buyToken wanted for the full sellAmount
        uint256 expiry;      // unix timestamp; fills revert after this
        uint256 salt;        // unique per order (replay protection)
    }

    bytes32 public constant ORDER_TYPEHASH = keccak256(
        "Order(address maker,address sellToken,address buyToken,uint256 sellAmount,uint256 buyAmount,uint256 expiry,uint256 salt)"
    );
    bytes32 private constant DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 private constant NAME_HASH = keccak256(bytes("SambLimitOrder"));
    bytes32 private constant VERSION_HASH = keccak256(bytes("2"));
    // secp256k1n / 2 — signatures with s above this are malleable twins and are rejected.
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    uint256 private immutable _CACHED_CHAIN_ID;
    bytes32 private immutable _CACHED_DOMAIN_SEPARATOR;

    mapping(bytes32 => uint256) public filled;    // orderHash => sellToken amount filled
    mapping(bytes32 => bool) public cancelled;    // orderHash => cancelled by maker

    uint256 private _lock = 1;

    event OrderFilled(bytes32 indexed orderHash, address indexed maker, address indexed taker, uint256 sellFilled, uint256 buyPaid);
    event OrderCancelled(bytes32 indexed orderHash, address indexed maker);

    modifier nonReentrant() {
        require(_lock == 1, "reentrant");
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor() {
        _CACHED_CHAIN_ID = block.chainid;
        _CACHED_DOMAIN_SEPARATOR = _buildDomainSeparator();
    }

    function _buildDomainSeparator() private view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    /// @notice EIP-712 domain separator (recomputed automatically after a chain-id change).
    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        if (block.chainid == _CACHED_CHAIN_ID) return _CACHED_DOMAIN_SEPARATOR;
        return _buildDomainSeparator();
    }

    function hashOrder(Order calldata o) public pure returns (bytes32) {
        return keccak256(abi.encode(ORDER_TYPEHASH, o.maker, o.sellToken, o.buyToken, o.sellAmount, o.buyAmount, o.expiry, o.salt));
    }

    function digest(Order calldata o) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), hashOrder(o)));
    }

    function _verify(Order calldata o, bytes calldata sig) internal view returns (bytes32 orderHash) {
        orderHash = hashOrder(o);
        require(!cancelled[orderHash], "cancelled");
        require(block.timestamp <= o.expiry, "expired");
        require(sig.length == 65, "bad sig");
        bytes32 r; bytes32 s; uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        require(v == 27 || v == 28, "bad sig");
        require(uint256(s) <= HALF_N, "bad sig");
        address signer = ecrecover(digest(o), v, r, s);
        require(signer == o.maker && signer != address(0), "bad signer");
    }

    /// @dev Low-level ERC-20 transferFrom that accepts tokens returning no data
    /// (USDT-style) and rejects targets without code, since a low-level call to an
    /// address with no code reports success.
    function _pull(address token, address from, address to, uint256 amount) private returns (bool) {
        if (token.code.length == 0) return false;
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!ok) return false;
        if (ret.length == 0) return true;               // USDT-style: no return value
        if (ret.length != 32) return false;
        return abi.decode(ret, (uint256)) == 1;         // strict true; garbage values fail
    }

    /// @notice Fill `fillSell` units of sellToken from a signed order.
    /// Taker pays proportional buyToken (rounded up) directly to the maker.
    function fillOrder(Order calldata o, bytes calldata sig, uint256 fillSell) external nonReentrant returns (uint256 buyPaid) {
        require(o.sellAmount > 0 && o.buyAmount > 0, "bad order");
        bytes32 orderHash = _verify(o, sig);
        uint256 already = filled[orderHash];
        require(fillSell > 0 && already + fillSell <= o.sellAmount, "exceeds order");
        buyPaid = (fillSell * o.buyAmount + o.sellAmount - 1) / o.sellAmount; // ceil, favours maker
        filled[orderHash] = already + fillSell;
        require(_pull(o.buyToken, msg.sender, o.maker, buyPaid), "buy transfer failed");
        require(_pull(o.sellToken, o.maker, msg.sender, fillSell), "sell transfer failed");
        emit OrderFilled(orderHash, o.maker, msg.sender, fillSell, buyPaid);
    }

    /// @notice Maker cancels their own order (idempotent).
    function cancelOrder(Order calldata o) external {
        require(msg.sender == o.maker, "not maker");
        bytes32 orderHash = hashOrder(o);
        cancelled[orderHash] = true;
        emit OrderCancelled(orderHash, o.maker);
    }

    /// @notice Unfilled sell amount; 0 if the order is cancelled or expired.
    /// Does not check the maker's balance/allowance or the signature.
    function remaining(Order calldata o) external view returns (uint256) {
        bytes32 orderHash = hashOrder(o);
        if (cancelled[orderHash] || block.timestamp > o.expiry) return 0;
        return o.sellAmount - filled[orderHash];
    }
}
