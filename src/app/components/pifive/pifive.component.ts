import { ChangeDetectionStrategy, Component, OnInit } from '@angular/core';
import * as p5 from 'p5';
import { debounceTime, fromEvent } from 'rxjs';

@Component({
  selector: 'app-pifive',
  templateUrl: './pifive.component.html',
  styleUrls: ['./pifive.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PifiveComponent implements OnInit {
  private p5Instance: p5 | undefined;
  private windowResize$ = fromEvent(window, 'resize').pipe(debounceTime(100));

  constructor() { }

  public ngAfterViewInit() {
    this.createCanvas();
    this.windowResize$.subscribe(() => {
      if (this.p5Instance) {
        this.p5Instance.resizeCanvas(this.p5Instance.windowWidth, this.p5Instance.windowHeight);
      }
    });
  }

  private createCanvas() {
    this.p5Instance = new p5(this.sketch.bind(this));
  }

  private sketch(p: p5) {
    let theShader: p5.Shader;

    p.preload = () => {
      theShader = p.loadShader('assets/alpha.vert.glsl', 'assets/alpha.frag.glsl');
      ;
    };

    p.setup = () => {
      p.createCanvas(p.windowWidth, p.windowHeight, p.WEBGL);
      p.shader(theShader);
    };

    p.draw = () => {
      theShader.setUniform('resolution', [
        p.width,
        p.height
      ]);
      theShader.setUniform('time', p.millis() / 1000.0);
      p.rect(0, 0, p.width, p.height);
    };
  }

  ngOnInit(): void {
  }
}
