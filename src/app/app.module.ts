import { NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { RouterModule } from '@angular/router';

import { AppComponent } from './app.component';
import { PifiveModule } from './components/pifive/pifive.module';

@NgModule({
  declarations: [
    AppComponent
  ],
  imports: [
    BrowserModule,
    RouterModule,
    PifiveModule
  ],
  providers: [],
  bootstrap: [AppComponent]
})
export class AppModule { }
