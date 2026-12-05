import { createApp } from 'vue';
import { enable as enableDarkReader } from 'darkreader';
import App from './App.vue';
import './style.css';

const app = createApp(App);
app.mount('#app');
if (localStorage.getItem('OShuaLarKY_Dark') === 'true') {
	enableDarkReader({ brightness: 100, contrast: 90, sepia: 10 });
}
