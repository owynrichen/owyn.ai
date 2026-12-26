# The gated Pocket TTS weights (voice cloning), at the revision the release pins, into the local model cache. The token
# is only read from the environment (pocket.sh) and never stored.
import os
from huggingface_hub import hf_hub_download
from common import CACHE

hf_hub_download('kyutai/pocket-tts', 'languages/english/model.safetensors', revision='db04f0e653473e5c7333c69686ac92b7460b0c1d',
                token=os.environ['HF_TOKEN'], cache_dir=CACHE + '/pocket-models/hub')
print('fetched')
