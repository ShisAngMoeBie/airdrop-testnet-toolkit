// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract SambFactoryToken {
    string public name;
    string public symbol;
    uint8 public decimals = 18;
    uint256 public totalSupply;
    address public owner;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory _name, string memory _symbol, uint256 supply, address creator) {
        name = _name;
        symbol = _symbol;
        owner = creator;
        totalSupply = supply;
        balanceOf[creator] = supply;
        emit Transfer(address(0), creator, supply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(balanceOf[msg.sender] >= value, "balance");
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        emit Transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        require(balanceOf[from] >= value, "balance");
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "allowance");
            allowance[from][msg.sender] = allowed - value;
        }
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
        return true;
    }
}

contract SambTokenFactory {
    address[] public tokens;
    mapping(address => address[]) public tokensByCreator;
    event TokenCreated(address indexed token, address indexed creator, string name, string symbol, uint256 supply);

    function createToken(string memory name, string memory symbol, uint256 supply) external returns (address token) {
        SambFactoryToken t = new SambFactoryToken(name, symbol, supply, msg.sender);
        token = address(t);
        tokens.push(token);
        tokensByCreator[msg.sender].push(token);
        emit TokenCreated(token, msg.sender, name, symbol, supply);
    }

    function tokenCount() external view returns (uint256) { return tokens.length; }
    function creatorTokenCount(address creator) external view returns (uint256) { return tokensByCreator[creator].length; }
}
