import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const worker = fileURLToPath(new URL('./inference-worker.mjs', import.meta.url))
export function inferenceEnvironment(geminiKey, openrouterKey) {
  return { GEMINI_API_KEY: String(geminiKey || ''), OPENROUTER_API_KEY: String(openrouterKey || '') }
}
export function isolatedVision(model, geminiKey, openrouterKey, image, prompt) {
  return new Promise((resolve,reject) => {
    // Node 24 permission mode denies filesystem access outside the worker,
    // child processes, workers and native addons. No inherited environment.
    const child = spawn(process.execPath, ['--permission','--allow-fs-read='+worker,worker], {
      env: inferenceEnvironment(geminiKey,openrouterKey), stdio:['pipe','pipe','ignore'],
      timeout:110000, killSignal:'SIGKILL',
    })
    let output='', overflow=false
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      if (overflow) return
      output+=chunk
      if(output.length>1024*1024){overflow=true;child.kill('SIGKILL')}
    })
    child.stdin.on('error',()=>{})
    child.on('error',()=>reject(Error('INFERENCE_WORKER_FAILED')))
    child.on('close',code=>{
      if(code!==0||overflow)return reject(Error('INFERENCE_WORKER_FAILED'))
      let reply
      try{reply=JSON.parse(output)}catch{return reject(Error('INFERENCE_WORKER_FAILED'))}
      if(reply?.ok===true)return resolve(reply.result)
      const reason=String(reply?.code||'')
      reject(Error(/^(?:MODEL_UNAPPROVED|INFERENCE_INPUT_UNBOUNDED|MULTIMODAL_[A-Z_]+(?:_[0-9]{3})?|OPENWEIGHT_[A-Z_]+(?:_[0-9]{3})?)$/.test(reason)?reason:'INFERENCE_WORKER_FAILED'))
    })
    child.stdin.end(JSON.stringify({model,image,prompt}))
  })
}
