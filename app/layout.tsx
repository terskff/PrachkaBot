import type {Metadata} from 'next';
import '../preview/preview.css';
import {bootGuard} from '@/lib/boot-guard';
export const metadata:Metadata={title:'Прачечная · СПбПУ 14',description:'Запись на стирку в Общежитии СПбПУ 14 на сегодня и завтра.',icons:{icon:'/favicon.svg'}};
// Runs without the React chunks. A failed JS download must not leave the
// server-rendered spinner forever. The mounted client owns API deadlines.
export default function Layout({children}:{children:React.ReactNode}){return <html lang="ru"><head><script dangerouslySetInnerHTML={{__html:bootGuard}}/></head><body>{children}<noscript>Для загрузки расписания включите JavaScript и откройте приложение снова.</noscript></body></html>;}
