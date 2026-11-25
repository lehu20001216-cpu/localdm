import { createRoot } from 'react-dom/client'
import './styles.css'
const root=createRoot(document.getElementById('root')!)
if(location.origin==='https://paletale.local'){
  void import('./ProductionApp').then(({ProductionApp})=>root.render(<ProductionApp/>)).catch(()=>root.render(<p role="alert">生产界面加载失败。</p>))
}else{
  void import('./App').then(({App})=>root.render(<App/>))
}
