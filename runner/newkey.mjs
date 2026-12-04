import { Wallet } from 'ethers';
import { GhostWallet } from './wallet.mjs';
const phrase = Wallet.createRandom().mnemonic.phrase;
console.log('NEW GHOSTBIRD PHRASE (save it offline; fund only what you can afford to lose):\n' + phrase + '\n');
console.log(new GhostWallet({ mnemonic: phrase, log: () => {} }).addresses);
