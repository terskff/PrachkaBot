import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'Прачечная · СПбПУ 14',description:'Запись на стирку в Общежитии СПбПУ 14. Только на завтра, без очереди у машинки.',icons:{icon:'/favicon.svg'}};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="ru"><head><script src="https://telegram.org/js/telegram-web-app.js?63" /></head><body>{children}</body></html>;}
