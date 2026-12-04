# API Curl Examples

Start the backend (`cd backend && npm run start`), then run:

```bash
# 1. Register an agent
curl -s -X POST http://localhost:4000/agents/register \
  -H "Content-Type: application/json" \
  -d '{"id":"agent-alpha","ensName":"alpha.warfare.eth","capabilities":"solidity,reentrancy"}'

# 2. Post a bounty request
curl -s -X POST http://localhost:4000/requests \
  -H "Content-Type: application/json" \
  -d '{"spec":"ETH vault with deposit and withdraw","bounty":"0.1 ETH"}'

# 3. Get round events (replace <ROUND_ID>)
curl -s http://localhost:4000/rounds/<ROUND_ID>/events

# 4. Get league standings
curl -s http://localhost:4000/league
```
