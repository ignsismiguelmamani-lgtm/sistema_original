function cargarLista(clave) {
    try {
        const dato = localStorage.getItem(clave);
        const valor = dato ? JSON.parse(dato) : [];
        return Array.isArray(valor) ? valor : [];
    } catch (error) {
        console.warn("No se pudo leer " + clave + ". Se inicia una lista vacía.", error);
        return [];
    }
}

let comerciantes = cargarLista("comerciantes");
let puestos = cargarLista("puestos");
let patentes = cargarLista("patentes");
let pagos = cargarLista("pagos");
let bitacoraInspecciones = cargarLista("bitacoraInspecciones");
let usuarioActivo = "";
let escanerQRInstancia = null;

// Clave interna de firma municipal para que otros escáneres externos no puedan leer ni falsificar el QR
const FIRMA_MUNICIPAL = "MUNI-CBBA-2026-SEC";

function guardarDatos() {
    try {
        localStorage.setItem("comerciantes", JSON.stringify(comerciantes));
        localStorage.setItem("puestos", JSON.stringify(puestos));
        localStorage.setItem("patentes", JSON.stringify(patentes));
        localStorage.setItem("pagos", JSON.stringify(pagos));
        localStorage.setItem("bitacoraInspecciones", JSON.stringify(bitacoraInspecciones));
        return true;
    } catch (error) {
        alert("El navegador no permitió guardar los datos. Abre el sistema con Chrome o Edge y habilita el almacenamiento del sitio.");
        console.error(error);
        return false;
    }
}

// =====================================================
// CODIFICACION CIFRADA INTERNA DEL QR (SOLO LECTURA EN APP INSPECTOR)
// No es una URL web publica: si se escanea con la camara normal
// de cualquier celular, solo muestra un codigo interno ilegible.
// =====================================================
function cifrarContenidoQR(objeto) {
    const json = JSON.stringify(objeto);
    const bytes = new TextEncoder().encode(json);
    const claveBytes = new TextEncoder().encode(FIRMA_MUNICIPAL);
    let xorStr = "";
    for (let i = 0; i < bytes.length; i++) {
        xorStr += String.fromCharCode(bytes[i] ^ claveBytes[i % claveBytes.length]);
    }
    return "MUNI_QR::" + btoa(xorStr);
}

function descifrarContenidoQR(textoCrudo) {
    const limpio = String(textoCrudo || "").trim();
    if (!limpio.startsWith("MUNI_QR::")) {
        throw new Error("El código escaneado no pertenece al sistema municipal autorizado.");
    }
    const base64 = limpio.slice("MUNI_QR::".length);
    const xorStr = atob(base64);
    const claveBytes = new TextEncoder().encode(FIRMA_MUNICIPAL);
    const bytes = new Uint8Array(xorStr.length);
    for (let i = 0; i < xorStr.length; i++) {
        bytes[i] = xorStr.charCodeAt(i) ^ claveBytes[i % claveBytes.length];
    }
    const datos = JSON.parse(new TextDecoder().decode(bytes));
    if (datos.sig !== FIRMA_MUNICIPAL) {
        throw new Error("Firma de seguridad inválida.");
    }
    return datos;
}

function calcularEstadoFinancieroPuesto(puesto) {
    const costoTotal = Number(puesto.costoTotal) || 0;
    const pagoInicial = Number(puesto.pagoInicial) || 0;

    const nombreTitular = (puesto.clienteNombre || "").trim().toLowerCase();
    const numPatente = (puesto.patenteNumero || "").trim().toLowerCase();
    const numPuesto = (puesto.numero || "").trim().toLowerCase();

    const pagosRelacionados = pagos.filter(pg => {
        const pgNombre = (pg.nombre || "").trim().toLowerCase();
        const pgPatente = (pg.patente || "").trim().toLowerCase();
        return (nombreTitular && pgNombre === nombreTitular) ||
               (numPatente && pgPatente === numPatente) ||
               (numPuesto && pgPatente === numPuesto);
    });

    const sumaPagosCaja = pagosRelacionados.reduce((acc, item) => acc + (Number(item.monto) || 0), 0);
    const totalPagado = sumaPagosCaja > 0 ? sumaPagosCaja : pagoInicial;
    const saldoPendiente = Math.max(0, costoTotal - totalPagado);

    const patentesRelacionadas = patentes.filter(pt =>
        (numPuesto && (pt.puesto || "").trim().toLowerCase() === numPuesto) ||
        (nombreTitular && (pt.comerciante || "").trim().toLowerCase() === nombreTitular)
    );

    return {
        costoTotal,
        totalPagado,
        saldoPendiente,
        pagosRelacionados,
        patentesRelacionadas
    };
}

function construirPayloadQRProtegido(puesto) {
    const fin = calcularEstadoFinancieroPuesto(puesto);
    const clienteEncontrado = comerciantes.find(
        c => (c.nombre || "").trim().toLowerCase() === (puesto.clienteNombre || "").trim().toLowerCase()
    );

    const payload = {
        sig: FIRMA_MUNICIPAL,
        p: puesto.numero,
        m: puesto.mercado,
        r: puesto.rubro,
        e: puesto.estado || "Ocupado",
        cn: puesto.clienteNombre || "Sin asignar",
        cc: puesto.clienteCarnet || (clienteEncontrado ? clienteEncontrado.carnet : "N/R"),
        ct: puesto.clienteTelefono || (clienteEncontrado ? clienteEncontrado.telefono : "N/R"),
        pt: puesto.patenteNumero || (fin.patentesRelacionadas[0]?.numero || "Sin patente"),
        pv: fin.patentesRelacionadas[0]?.fecha || "No registrada",
        tot: fin.costoTotal,
        pag: fin.totalPagado,
        fal: fin.saldoPendiente,
        reg: fin.pagosRelacionados.slice(-5).map(pg => ({
            f: pg.fecha,
            m: Number(pg.monto) || 0,
            met: pg.metodo || "Efectivo"
        })),
        gen: new Date().toLocaleDateString("es-BO")
    };

    return cifrarContenidoQR(payload);
}

// =====================================================
// PANEL PRINCIPAL (ADMINISTRADOR)
// =====================================================
function mostrarInicio() {
    let totalRecaudado = pagos.reduce((total, pago) => total + pago.monto, 0);

    let hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    let vencidas = patentes.filter(p =>
        new Date(p.fecha + "T00:00:00") < hoy
    ).length;

    document.getElementById("contenido").innerHTML = `
        <h2>Panel principal</h2>
        <p>Resumen general de la gestión municipal.</p>

        <div class="estadisticas">
            <div class="tarjeta">
                <h3>Comerciantes</h3>
                <h1>${comerciantes.length}</h1>
            </div>

            <div class="tarjeta">
                <h3>Puestos registrados</h3>
                <h1>${puestos.length}</h1>
            </div>

            <div class="tarjeta">
                <h3>Patentes</h3>
                <h1>${patentes.length}</h1>
            </div>

            <div class="tarjeta">
                <h3>Patentes vencidas</h3>
                <h1>${vencidas}</h1>
            </div>

            <div class="tarjeta">
                <h3>Total recaudado</h3>
                <h1>Bs ${totalRecaudado.toFixed(2)}</h1>
            </div>
        </div>

        <h3>Bienvenido al sistema</h3>
        <p>Seleccione un módulo para administrar la información.</p>
    `;
}

// COMERCIANTES
function mostrarComerciantes() {
    document.getElementById("contenido").innerHTML = `
        <h2>Registro de comerciantes</h2>

        <input id="nombre" placeholder="Nombre completo">
        <input id="carnet" placeholder="Número de carnet">
        <input id="telefono" placeholder="Número de teléfono">

        <button onclick="registrarComerciante()">Registrar comerciante</button>

        <h3>Lista de comerciantes</h3>

        <table border="1" cellpadding="10">
            <thead>
                <tr>
                    <th>Nombre</th>
                    <th>Carnet</th>
                    <th>Teléfono</th>
                </tr>
            </thead>
            <tbody id="listaComerciantes"></tbody>
        </table>
    `;
    actualizarLista();
}

function registrarComerciante() {
    let nombre = document.getElementById("nombre").value.trim();
    let carnet = document.getElementById("carnet").value.trim();
    let telefono = document.getElementById("telefono").value.trim();

    if (!nombre || !carnet || !telefono) {
        alert("Complete todos los campos");
        return;
    }

    comerciantes.push({ nombre, carnet, telefono });
    actualizarLista();
    guardarDatos();

    document.getElementById("nombre").value = "";
    document.getElementById("carnet").value = "";
    document.getElementById("telefono").value = "";

    alert("Comerciante registrado");
}

function actualizarLista() {
    let lista = document.getElementById("listaComerciantes");
    if (!lista) return;

    lista.innerHTML = "";

    comerciantes.forEach(c => {
        lista.innerHTML += `
            <tr>
                <td>${escaparHTML(c.nombre)}</td>
                <td>${escaparHTML(c.carnet)}</td>
                <td>${escaparHTML(c.telefono)}</td>
            </tr>
        `;
    });
}

// =====================================================
// PUESTOS + ADJUDICACION / COMPRA + GENERACION DE QR PROTEGIDO
// =====================================================
function mostrarPuestos() {
    document.getElementById("contenido").innerHTML = `
        <h2>Registro y Adjudicación de Puestos (con Credencial QR Protegida)</h2>
        <p>Al completar la compra/asignación del puesto, se generará un código QR cifrado que <strong>únicamente puede ser leído desde la cuenta del Inspector Municipal</strong>.</p>

        <div class="formulario-puesto-grid">
            <input id="numeroPuesto" placeholder="Número de puesto (Ej. P-15)">
            <input id="nombreMercado" placeholder="Nombre del mercado (Ej. Mercado Central)">
            <input id="rubro" placeholder="Rubro comercial (Ej. Abarrotes)">

            <input id="clientePuesto" list="opcionesComerciantes" placeholder="Nombre del cliente / comprador">
            <datalist id="opcionesComerciantes">
                ${comerciantes.map(c => `<option value="${escaparHTML(c.nombre)}">`).join("")}
            </datalist>
            <input id="carnetClientePuesto" placeholder="Carnet (CI) del cliente">
            <input id="telefonoClientePuesto" placeholder="Teléfono del cliente">

            <input id="patentePuesto" placeholder="N° de Patente / Registro (Ej. PAT-015)">
            <input type="number" id="costoTotalPuesto" min="0" step="0.01" placeholder="Costo total del puesto (Bs)">
            <input type="number" id="pagoInicialPuesto" min="0" step="0.01" placeholder="Monto pagado inicial (Bs)">

            <button type="button" onclick="registrarPuesto()">Completar Registro y Generar QR</button>
        </div>

        <div id="contenedorCredencialQR"></div>

        <h3>Lista de puestos registrados</h3>

        <div class="tabla-responsive">
            <table border="1" cellpadding="10">
                <thead>
                    <tr>
                        <th>N° Puesto</th>
                        <th>Mercado</th>
                        <th>Rubro</th>
                        <th>Cliente Titular</th>
                        <th>Pagado</th>
                        <th>Falta</th>
                        <th>Credencial QR</th>
                    </tr>
                </thead>
                <tbody id="listaPuestos"></tbody>
            </table>
        </div>
    `;
    actualizarPuestos();
}

function registrarPuesto() {
    let numero = document.getElementById("numeroPuesto").value.trim();
    let mercado = document.getElementById("nombreMercado").value.trim();
    let rubro = document.getElementById("rubro").value.trim();
    let clienteNombre = document.getElementById("clientePuesto").value.trim();
    let clienteCarnet = document.getElementById("carnetClientePuesto").value.trim();
    let clienteTelefono = document.getElementById("telefonoClientePuesto").value.trim();
    let patenteNumero = document.getElementById("patentePuesto").value.trim();
    let costoTotal = Number(document.getElementById("costoTotalPuesto").value) || 0;
    let pagoInicial = Number(document.getElementById("pagoInicialPuesto").value) || 0;

    if (!numero || !mercado || !rubro || !clienteNombre) {
        alert("Complete al menos el número de puesto, mercado, rubro y nombre del cliente.");
        return;
    }

    if (pagoInicial > costoTotal && costoTotal > 0) {
        alert("El monto pagado inicial no puede ser mayor al costo total del puesto.");
        return;
    }

    const existeComerciante = comerciantes.some(
        c => (c.nombre || "").trim().toLowerCase() === clienteNombre.toLowerCase()
    );
    if (!existeComerciante) {
        comerciantes.push({
            nombre: clienteNombre,
            carnet: clienteCarnet || "S/N",
            telefono: clienteTelefono || "S/N"
        });
    }

    const hoyISO = new Date().toISOString().slice(0, 10);
    if (pagoInicial > 0) {
        pagos.push({
            nombre: clienteNombre,
            patente: patenteNumero || numero,
            monto: pagoInicial,
            fecha: hoyISO,
            metodo: "Adjudicación de puesto",
            registradoPor: usuarioActivo || "admin"
        });
    }

    if (patenteNumero) {
        const existePatente = patentes.some(
            pt => (pt.numero || "").trim().toLowerCase() === patenteNumero.toLowerCase()
        );
        if (!existePatente) {
            const unAnio = new Date();
            unAnio.setFullYear(unAnio.getFullYear() + 1);
            patentes.push({
                numero: patenteNumero,
                comerciante: clienteNombre,
                puesto: numero,
                fecha: unAnio.toISOString().slice(0, 10)
            });
        }
    }

    const nuevoPuesto = {
        numero,
        mercado,
        rubro,
        estado: "Ocupado",
        clienteNombre,
        clienteCarnet,
        clienteTelefono,
        patenteNumero,
        costoTotal,
        pagoInicial
    };

    puestos.push(nuevoPuesto);
    guardarDatos();
    actualizarPuestos();

    ["numeroPuesto", "nombreMercado", "rubro", "clientePuesto",
     "carnetClientePuesto", "telefonoClientePuesto", "patentePuesto",
     "costoTotalPuesto", "pagoInicialPuesto"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    mostrarCredencialQRPuesto(puestos.length - 1);
}

function mostrarCredencialQRPuesto(indice) {
    const puesto = puestos[indice];
    if (!puesto) return;

    const contenedor = document.getElementById("contenedorCredencialQR");
    if (!contenedor) return;

    const fin = calcularEstadoFinancieroPuesto(puesto);
    const payloadCifrado = construirPayloadQRProtegido(puesto);

    contenedor.innerHTML = `
        <div class="tarjeta-qr-credencial" id="tarjetaImprimirQR">
            <h3>CREDENCIAL MUNICIPAL DE PUESTO</h3>
            <p><strong>Mercado:</strong> ${escaparHTML(puesto.mercado)} | <strong>Puesto:</strong> ${escaparHTML(puesto.numero)}</p>
            <div id="codigoQRGenerado" class="contenedor-codigo-qr"></div>
            <p style="font-size:12px; color:#526779; margin:4px 0 10px;">
                QR cifrado — Lectura exclusiva mediante el escáner oficial del Inspector Municipal.
            </p>
            <div class="resumen-credencial">
                <div><strong>Titular:</strong> ${escaparHTML(puesto.clienteNombre || "Sin asignar")}</div>
                <div><strong>CI:</strong> ${escaparHTML(puesto.clienteCarnet || "N/R")} | <strong>Rubro:</strong> ${escaparHTML(puesto.rubro)}</div>
                <div><strong>Patente:</strong> ${escaparHTML(puesto.patenteNumero || "Sin patente")}</div>
                <div><strong>Costo total:</strong> Bs ${fin.costoTotal.toFixed(2)}</div>
                <div><strong>Pagado:</strong> Bs ${fin.totalPagado.toFixed(2)} | <strong>Falta:</strong> Bs ${fin.saldoPendiente.toFixed(2)}</div>
            </div>
            <div class="botones-qr no-imprimir">
                <button type="button" onclick="window.print()">Imprimir Credencial QR</button>
                <button type="button" onclick="copiarCodigoQR(${indice})" style="background:#526779;">Copiar código cifrado</button>
            </div>
        </div>
    `;

    const cajaQR = document.getElementById("codigoQRGenerado");
    if (typeof QRCode !== "undefined" && cajaQR) {
        new QRCode(cajaQR, {
            text: payloadCifrado,
            width: 210,
            height: 210,
            colorDark: "#123b5d",
            colorLight: "#ffffff",
            correctLevel: QRCode.CorrectLevel.M
        });
    } else if (cajaQR) {
        cajaQR.innerHTML = `<p style="color:#c74343;">No se pudo cargar la librería QR (requiere conexión a internet).</p>`;
    }

    contenedor.scrollIntoView({ behavior: "smooth" });
}

function copiarCodigoQR(indice) {
    const puesto = puestos[indice];
    if (!puesto) return;
    const codigo = construirPayloadQRProtegido(puesto);
    if (navigator.clipboard) {
        navigator.clipboard.writeText(codigo)
            .then(() => alert("Código cifrado del QR copiado al portapapeles."))
            .catch(() => prompt("Copia este código cifrado:", codigo));
    } else {
        prompt("Copia este código cifrado:", codigo);
    }
}

function actualizarPuestos() {
    let lista = document.getElementById("listaPuestos");
    if (!lista) return;

    lista.innerHTML = "";

    puestos.forEach((p, idx) => {
        const fin = calcularEstadoFinancieroPuesto(p);
        lista.innerHTML += `
            <tr>
                <td>${escaparHTML(p.numero)}</td>
                <td>${escaparHTML(p.mercado)}</td>
                <td>${escaparHTML(p.rubro)}</td>
                <td>${escaparHTML(p.clienteNombre || "Disponible")}</td>
                <td>Bs ${fin.totalPagado.toFixed(2)}</td>
                <td>Bs ${fin.saldoPendiente.toFixed(2)}</td>
                <td>
                    <button type="button" class="btn-qr-tabla" onclick="mostrarCredencialQRPuesto(${idx})">
                        Ver / Imprimir QR
                    </button>
                </td>
            </tr>
        `;
    });
}

// PATENTES
function mostrarPatentes() {
    document.getElementById("contenido").innerHTML = `
        <h2>Registro y control de patentes</h2>

        <input id="numeroPatente" placeholder="Número de patente">
        <input id="comerciantePatente" placeholder="Nombre del comerciante">
        <input id="puestoPatente" placeholder="Número de puesto">

        <label>Fecha de vencimiento:</label>
        <input type="date" id="fechaVencimiento">

        <button onclick="registrarPatente()">Registrar patente</button>

        <h3>Lista de patentes</h3>

        <table border="1" cellpadding="10">
            <thead>
                <tr>
                    <th>Número</th>
                    <th>Comerciante</th>
                    <th>Puesto</th>
                    <th>Vencimiento</th>
                    <th>Estado</th>
                </tr>
            </thead>
            <tbody id="listaPatentes"></tbody>
        </table>
    `;
    actualizarPatentes();
}

function registrarPatente() {
    let numero = document.getElementById("numeroPatente").value;
    let comerciante = document.getElementById("comerciantePatente").value;
    let puesto = document.getElementById("puestoPatente").value;
    let fecha = document.getElementById("fechaVencimiento").value;

    if (!numero || !comerciante || !puesto || !fecha) {
        alert("Complete todos los campos");
        return;
    }

    patentes.push({ numero, comerciante, puesto, fecha });
    actualizarPatentes();
    guardarDatos();

    document.getElementById("numeroPatente").value = "";
    document.getElementById("comerciantePatente").value = "";
    document.getElementById("puestoPatente").value = "";
    document.getElementById("fechaVencimiento").value = "";

    alert("Patente registrada");
}

function actualizarPatentes() {
    let lista = document.getElementById("listaPatentes");
    if (!lista) return;

    lista.innerHTML = "";

    let hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    patentes.forEach(p => {
        let vencimiento = new Date(p.fecha + "T00:00:00");
        let estado = vencimiento < hoy ? "Vencida" : "Vigente";

        lista.innerHTML += `
            <tr>
                <td>${escaparHTML(p.numero)}</td>
                <td>${escaparHTML(p.comerciante)}</td>
                <td>${escaparHTML(p.puesto)}</td>
                <td>${escaparHTML(p.fecha)}</td>
                <td>${estado}</td>
            </tr>
        `;
    });
}

// PAGOS
function mostrarPagos() {
    document.getElementById("contenido").innerHTML = `
        <h2>Registro y control de pagos</h2>

        <input id="nombrePago" placeholder="Nombre del comerciante">
        <input id="patentePago" placeholder="Número de patente o puesto">
        <input type="number" id="montoPago" placeholder="Monto en Bs">

        <label>Fecha de pago:</label>
        <input type="date" id="fechaPago">

        <button onclick="registrarPago()">Registrar pago</button>

        <h3>Historial de pagos</h3>

        <table border="1" cellpadding="10">
            <thead>
                <tr>
                    <th>Comerciante</th>
                    <th>Patente / Puesto</th>
                    <th>Monto</th>
                    <th>Fecha</th>
                </tr>
            </thead>
            <tbody id="listaPagos"></tbody>
        </table>

        <h3 id="totalPagos">Total recaudado: Bs 0</h3>
    `;
    actualizarPagos();
}

function registrarPago() {
    let nombre = document.getElementById("nombrePago").value;
    let patente = document.getElementById("patentePago").value;
    let monto = Number(document.getElementById("montoPago").value);
    let fecha = document.getElementById("fechaPago").value;

    if (!nombre || !patente || monto <= 0 || !fecha) {
        alert("Complete todos los campos correctamente");
        return;
    }

    pagos.push({ nombre, patente, monto, fecha });
    actualizarPagos();
    guardarDatos();

    document.getElementById("nombrePago").value = "";
    document.getElementById("patentePago").value = "";
    document.getElementById("montoPago").value = "";
    document.getElementById("fechaPago").value = "";

    alert("Pago registrado.");
}

function actualizarPagos() {
    let lista = document.getElementById("listaPagos");
    if (!lista) return;

    lista.innerHTML = "";
    let total = 0;

    pagos.forEach(p => {
        total += p.monto;

        lista.innerHTML += `
            <tr>
                <td>${escaparHTML(p.nombre)}</td>
                <td>${escaparHTML(p.patente)}</td>
                <td>Bs ${p.monto.toFixed(2)}</td>
                <td>${escaparHTML(p.fecha)}</td>
            </tr>
        `;
    });

    document.getElementById("totalPagos").innerText =
        "Total recaudado: Bs " + total.toFixed(2);
}

// =====================================================
// ACCESO AL SISTEMA: ADMINISTRADOR, CAJERO E INSPECTOR
// =====================================================
function iniciarSesion() {
    let usuario = document.getElementById("usuario").value.trim();
    let contrasena = document.getElementById("contrasena").value;

    document.getElementById("mensaje").innerText = "";

    // Cuenta administrativa
    if (usuario === "admin" && contrasena === "12345") {
        usuarioActivo = "admin";
        ocultarTodasLasPantallas();
        document.getElementById("sistema").style.display = "block";
        mostrarInicio();
        return;
    }

    // Cuenta de caja
    if (usuario === "cajero" && contrasena === "caja123") {
        usuarioActivo = "cajero";
        ocultarTodasLasPantallas();
        document.getElementById("sistemaCajero").style.display = "block";
        mostrarCaja();
        return;
    }

    // Cuenta exclusiva del Inspector Municipal
    if (usuario === "inspector" && contrasena === "insp123") {
        usuarioActivo = "inspector";
        ocultarTodasLasPantallas();
        document.getElementById("sistemaInspector").style.display = "block";
        mostrarEscanerInspector();
        return;
    }

    document.getElementById("mensaje").innerText =
        "Usuario o contraseña incorrectos";
}

function ocultarTodasLasPantallas() {
    detenerCamaraInspector();
    document.getElementById("login").style.display = "none";
    document.getElementById("sistema").style.display = "none";
    document.getElementById("sistemaCajero").style.display = "none";
    document.getElementById("sistemaInspector").style.display = "none";
    document.getElementById("sistemaCliente").style.display = "none";
}

// CERRAR SESION
function cerrarSesion() {
    ocultarTodasLasPantallas();
    usuarioActivo = "";
    document.getElementById("login").style.display = "flex";

    document.getElementById("usuario").value = "";
    document.getElementById("contrasena").value = "";
    document.getElementById("mensaje").innerText = "";
}

// MAPA VISUAL DE PUESTOS (ADMIN)
function mostrarMapaPuestos() {
    let contenido = document.getElementById("contenido");

    contenido.innerHTML = `
        <h2>Mapa de puestos municipales</h2>

        <p>Visualización y control de los puestos registrados.</p>

        <div class="leyenda-mapa">
            <span class="disponible">Disponible</span>
            <span class="ocupado">Ocupado</span>
            <span class="mantenimiento">Mantenimiento</span>
        </div>

        <div id="mapaPuestos" class="mapa-puestos"></div>

        <div id="detallePuesto" class="detalle-puesto">
            <p>Selecciona un puesto para consultar sus datos.</p>
        </div>
    `;

    dibujarMapa();
}

function dibujarMapa() {
    let mapa = document.getElementById("mapaPuestos");
    if (!mapa) return;

    mapa.innerHTML = "";

    if (puestos.length === 0) {
        mapa.innerHTML = `
            <p>No existen puestos registrados.
            Primero registra puestos en el módulo Puestos.</p>
        `;
        return;
    }

    puestos.forEach((puesto, indice) => {
        if (!puesto.estado) {
            puesto.estado = "Disponible";
        }

        let clase = "puesto-disponible";
        if (puesto.estado === "Ocupado") clase = "puesto-ocupado";
        if (puesto.estado === "Mantenimiento") clase = "puesto-mantenimiento";

        mapa.innerHTML += `
            <button class="puesto-mapa ${clase}"
                onclick="verDetallePuesto(${indice})">
                <strong>Puesto ${escaparHTML(puesto.numero)}</strong>
                <small>${escaparHTML(puesto.estado)}</small>
            </button>
        `;
    });

    guardarDatos();
}

function verDetallePuesto(indice) {
    let puesto = puestos[indice];
    const fin = calcularEstadoFinancieroPuesto(puesto);

    document.getElementById("detallePuesto").innerHTML = `
        <h3>Información del puesto</h3>

        <p><strong>Número:</strong> ${escaparHTML(puesto.numero)}</p>
        <p><strong>Mercado:</strong> ${escaparHTML(puesto.mercado)}</p>
        <p><strong>Rubro:</strong> ${escaparHTML(puesto.rubro)}</p>
        <p><strong>Cliente titular:</strong> ${escaparHTML(puesto.clienteNombre || "Sin asignar")}</p>
        <p><strong>Pagado:</strong> Bs ${fin.totalPagado.toFixed(2)} | <strong>Falta:</strong> Bs ${fin.saldoPendiente.toFixed(2)}</p>
        <p><strong>Estado actual:</strong> ${escaparHTML(puesto.estado)}</p>

        <label>Cambiar estado:</label>

        <select id="nuevoEstado">
            <option value="Disponible">Disponible</option>
            <option value="Ocupado">Ocupado</option>
            <option value="Mantenimiento">Mantenimiento</option>
        </select>

        <button onclick="cambiarEstadoPuesto(${indice})">
            Actualizar estado
        </button>
    `;

    document.getElementById("nuevoEstado").value = puesto.estado;
}

function cambiarEstadoPuesto(indice) {
    let nuevoEstado = document.getElementById("nuevoEstado").value;
    puestos[indice].estado = nuevoEstado;
    guardarDatos();
    dibujarMapa();
    verDetallePuesto(indice);
    alert("Estado del puesto actualizado");
}

/* =====================================================
   MODULO EXCLUSIVO DEL INSPECTOR MUNICIPAL
   - Acceso restringido solo con usuario/contraseña de inspector
   - Escáner QR con cámara + lectura desde imagen QR + código cifrado
   - Decodifica credenciales firmadas (ilegibles en cámaras externas)
===================================================== */
function mostrarEscanerInspector() {
    if (usuarioActivo !== "inspector") return;
    detenerCamaraInspector();

    const contenido = document.getElementById("contenidoInspector");
    contenido.innerHTML = `
        <h2>Escáner Oficial de Inspección</h2>
        <div class="aviso-seguridad-qr">
            <strong>Modo de Seguridad Activo:</strong> Los códigos QR generados por el municipio están cifrados. Solo esta sesión autorizada de Inspector puede descifrar y mostrar los datos privados del comerciante y sus pagos.
        </div>

        <div class="panel-escaner-box">
            <h3>Escanear Credencial QR del Puesto</h3>
            <p>Apunta la cámara al código QR pegado en el puesto municipal.</p>

            <div class="botones-qr">
                <button type="button" class="btn-inspector-accion" onclick="iniciarCamaraInspector()">
                    Activar Cámara Escáner
                </button>
                <button type="button" class="btn-inspector-secundario" onclick="detenerCamaraInspector()">
                    Detener Cámara
                </button>
            </div>

            <div id="lectorCamaraQR"></div>
            <p id="estadoCamaraInspector" style="font-size:13px; color:#526779;"></p>

            <div class="caja-verificacion-alternativa">
                <label for="archivoQRInspector">O selecciona una foto/imagen del código QR:</label>
                <input type="file" id="archivoQRInspector" accept="image/*" onchange="escanearImagenQRInspector(event)">

                <label for="codigoManualInspector" style="margin-top:12px;">O pega el código cifrado (MUNI_QR::...):</label>
                <div class="fila-input-inspector">
                    <input type="text" id="codigoManualInspector" placeholder="Pega aquí el contenido leído del QR">
                    <button type="button" class="btn-inspector-accion" onclick="procesarCodigoManualInspector()">
                        Verificar QR
                    </button>
                </div>
            </div>
        </div>

        <div id="resultadoInspeccionInspector"></div>
    `;
}

function iniciarCamaraInspector() {
    if (usuarioActivo !== "inspector") {
        alert("Acceso no autorizado.");
        return;
    }

    const estadoEl = document.getElementById("estadoCamaraInspector");
    if (typeof Html5Qrcode === "undefined") {
        if (estadoEl) estadoEl.innerText = "La librería del escáner no cargó. Verifica tu conexión a internet.";
        return;
    }

    detenerCamaraInspector();

    escanerQRInstancia = new Html5Qrcode("lectorCamaraQR");
    if (estadoEl) estadoEl.innerText = "Solicitando permiso de cámara...";

    escanerQRInstancia.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (textoDecodificado) => {
            detenerCamaraInspector();
            if (estadoEl) estadoEl.innerText = "Código QR detectado correctamente.";
            procesarLecturaQRInspector(textoDecodificado);
        },
        () => {
            // Ignora cuadros sin QR
        }
    ).catch(err => {
        console.error(err);
        if (estadoEl) {
            estadoEl.innerText = "No se pudo abrir la cámara (asegúrate de dar permisos o abrir en HTTPS/localhost). Puedes subir una imagen del QR abajo.";
        }
    });
}

function detenerCamaraInspector() {
    if (escanerQRInstancia) {
        try {
            escanerQRInstancia.stop().then(() => {
                escanerQRInstancia.clear();
                escanerQRInstancia = null;
            }).catch(() => {
                escanerQRInstancia = null;
            });
        } catch (e) {
            escanerQRInstancia = null;
        }
    }
}

function escanearImagenQRInspector(evento) {
    if (usuarioActivo !== "inspector") return;
    const archivo = evento.target.files && evento.target.files[0];
    if (!archivo) return;

    const estadoEl = document.getElementById("estadoCamaraInspector");
    if (typeof Html5Qrcode === "undefined") {
        alert("Librería de escaneo no disponible sin conexión.");
        return;
    }

    detenerCamaraInspector();
    const lectorArchivo = new Html5Qrcode("lectorCamaraQR");
    if (estadoEl) estadoEl.innerText = "Analizando imagen del QR...";

    lectorArchivo.scanFile(archivo, true)
        .then(textoDecodificado => {
            lectorArchivo.clear();
            if (estadoEl) estadoEl.innerText = "QR leído desde la imagen.";
            procesarLecturaQRInspector(textoDecodificado);
        })
        .catch(err => {
            console.error(err);
            if (estadoEl) estadoEl.innerText = "No se detectó un código QR válido en esa imagen.";
        });
}

function procesarCodigoManualInspector() {
    if (usuarioActivo !== "inspector") return;
    const texto = document.getElementById("codigoManualInspector")?.value || "";
    procesarLecturaQRInspector(texto);
}

function procesarLecturaQRInspector(textoCrudo) {
    if (usuarioActivo !== "inspector") {
        alert("Acceso denegado. Debe iniciar sesión como Inspector Municipal.");
        return;
    }

    const contenedor = document.getElementById("resultadoInspeccionInspector");
    if (!contenedor) return;

    try {
        const d = descifrarContenidoQR(textoCrudo);

        // Si el dispositivo tiene datos locales actualizados de ese puesto, cruzarlos en tiempo real
        const puestoLocal = puestos.find(
            p => (p.numero || "").trim().toLowerCase() === (d.p || "").trim().toLowerCase()
        );

        let costoTotal = Number(d.tot) || 0;
        let totalPagado = Number(d.pag) || 0;
        let saldoPendiente = Number(d.fal) || 0;
        let historial = Array.isArray(d.reg) ? d.reg : [];
        let estadoPuesto = d.e;

        if (puestoLocal) {
            const finActual = calcularEstadoFinancieroPuesto(puestoLocal);
            costoTotal = finActual.costoTotal;
            totalPagado = finActual.totalPagado;
            saldoPendiente = finActual.saldoPendiente;
            estadoPuesto = puestoLocal.estado || estadoPuesto;
            if (finActual.pagosRelacionados.length > 0) {
                historial = finActual.pagosRelacionados.slice(-5).map(pg => ({
                    f: pg.fecha,
                    m: Number(pg.monto) || 0,
                    met: pg.metodo || "Efectivo"
                }));
            }
        }

        const estaSolvente = saldoPendiente <= 0;

        // Registrar en la bitácora del inspector
        bitacoraInspecciones.unshift({
            puesto: d.p,
            mercado: d.m,
            titular: d.cn,
            estadoPago: estaSolvente ? "Solvente" : `Debe Bs ${saldoPendiente.toFixed(2)}`,
            fechaHora: new Date().toLocaleString("es-BO")
        });
        guardarDatos();

        const historialHTML = historial.length > 0
            ? `<table>
                <thead>
                    <tr>
                        <th>Fecha</th>
                        <th>Monto</th>
                        <th>Método</th>
                    </tr>
                </thead>
                <tbody>
                    ${historial.map(r => `
                        <tr>
                            <td>${escaparHTML(r.f)}</td>
                            <td>Bs ${(Number(r.m) || 0).toFixed(2)}</td>
                            <td>${escaparHTML(r.met)}</td>
                        </tr>
                    `).join("")}
                </tbody>
               </table>`
            : `<p class="nota-caja">Sin pagos adicionales registrados.</p>`;

        contenedor.innerHTML = `
            <div class="ficha-bloque" style="border-width:2px; background:#ffffff;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                    <h2 style="margin:0; color:#8c2d19;">Puesto N° ${escaparHTML(d.p)} — ${escaparHTML(d.m)}</h2>
                    <span class="badge-estado ${estaSolvente ? "badge-solvente" : "badge-pendiente"}">
                        ${estaSolvente ? "AL DÍA / SOLVENTE" : "CON SALDO PENDIENTE"}
                    </span>
                </div>
                <p><strong>Rubro autorizado:</strong> ${escaparHTML(d.r)} | <strong>Estado:</strong> ${escaparHTML(estadoPuesto)}</p>

                <div class="ficha-bloque">
                    <h3>1. Datos del Cliente / Titular</h3>
                    <p><strong>Nombre completo:</strong> ${escaparHTML(d.cn)}</p>
                    <p><strong>Cédula de Identidad (CI):</strong> ${escaparHTML(d.cc)}</p>
                    <p><strong>Teléfono:</strong> ${escaparHTML(d.ct)}</p>
                </div>

                <div class="ficha-bloque">
                    <h3>2. Estado de Pagos del Puesto</h3>
                    <div class="ficha-grid">
                        <div class="caja-monto">
                            <span>Costo Total</span>
                            <strong>Bs ${costoTotal.toFixed(2)}</strong>
                        </div>
                        <div class="caja-monto pagado">
                            <span>Total Pagado</span>
                            <strong>Bs ${totalPagado.toFixed(2)}</strong>
                        </div>
                        <div class="caja-monto deuda">
                            <span>Lo que falta</span>
                            <strong>Bs ${saldoPendiente.toFixed(2)}</strong>
                        </div>
                    </div>
                </div>

                <div class="ficha-bloque">
                    <h3>3. Registros y Comprobantes</h3>
                    <p><strong>N° Patente / Registro:</strong> ${escaparHTML(d.pt)}</p>
                    <p><strong>Vencimiento de Patente:</strong> ${escaparHTML(d.pv)}</p>
                    <p><strong>Emisión de Credencial:</strong> ${escaparHTML(d.gen)}</p>
                    ${historialHTML}
                </div>
            </div>
        `;
        contenedor.scrollIntoView({ behavior: "smooth" });
    } catch (error) {
        console.error(error);
        contenedor.innerHTML = `
            <div class="ficha-bloque" style="border-left-color:#c74343; background:#fef2f2;">
                <h3 style="color:#c74343;">QR no válido o no autorizado</h3>
                <p>${escaparHTML(error.message || "El código escaneado no corresponde a una credencial oficial del mercado municipal.")}</p>
            </div>
        `;
    }
}

function mostrarConsultaPuestosInspector() {
    if (usuarioActivo !== "inspector") return;
    detenerCamaraInspector();

    const contenido = document.getElementById("contenidoInspector");
    contenido.innerHTML = `
        <h2>Puestos Registrados (Consulta de Fiscalización)</h2>
        <p>Vista de solo lectura. El inspector no puede modificar montos, patentes ni titulares.</p>
        <div class="tabla-responsive">
            <table>
                <thead>
                    <tr>
                        <th>N° Puesto</th>
                        <th>Mercado</th>
                        <th>Rubro</th>
                        <th>Titular</th>
                        <th>Estado</th>
                        <th>Pagado</th>
                        <th>Falta</th>
                    </tr>
                </thead>
                <tbody id="tablaPuestosInspector"></tbody>
            </table>
        </div>
    `;

    const tbody = document.getElementById("tablaPuestosInspector");
    if (puestos.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7">No hay puestos registrados en este navegador. Use el Escáner QR para leer credenciales impresas.</td></tr>`;
        return;
    }

    tbody.innerHTML = puestos.map(p => {
        const fin = calcularEstadoFinancieroPuesto(p);
        return `
            <tr>
                <td>${escaparHTML(p.numero)}</td>
                <td>${escaparHTML(p.mercado)}</td>
                <td>${escaparHTML(p.rubro)}</td>
                <td>${escaparHTML(p.clienteNombre || "Sin asignar")}</td>
                <td>${escaparHTML(p.estado || "Disponible")}</td>
                <td>Bs ${fin.totalPagado.toFixed(2)}</td>
                <td>Bs ${fin.saldoPendiente.toFixed(2)}</td>
            </tr>
        `;
    }).join("");
}

function mostrarHistorialInspecciones() {
    if (usuarioActivo !== "inspector") return;
    detenerCamaraInspector();

    const contenido = document.getElementById("contenidoInspector");
    contenido.innerHTML = `
        <h2>Bitácora de Inspecciones Realizadas</h2>
        <p>Registro de los puestos escaneados durante el turno de inspección.</p>
        <div class="tabla-responsive">
            <table>
                <thead>
                    <tr>
                        <th>Fecha y Hora</th>
                        <th>Puesto</th>
                        <th>Mercado</th>
                        <th>Titular</th>
                        <th>Resultado</th>
                    </tr>
                </thead>
                <tbody id="tablaBitacoraInspector"></tbody>
            </table>
        </div>
    `;

    const tbody = document.getElementById("tablaBitacoraInspector");
    if (bitacoraInspecciones.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5">Aún no se han escaneado puestos en esta sesión.</td></tr>`;
        return;
    }

    tbody.innerHTML = bitacoraInspecciones.map(item => `
        <tr>
            <td>${escaparHTML(item.fechaHora)}</td>
            <td>${escaparHTML(item.puesto)}</td>
            <td>${escaparHTML(item.mercado)}</td>
            <td>${escaparHTML(item.titular)}</td>
            <td>${escaparHTML(item.estadoPago)}</td>
        </tr>
    `).join("");
}

/* =====================================================
   MODULO DE CAJERO
===================================================== */
function mostrarCaja() {
    const contenido = document.getElementById("contenidoCajero");
    if (!contenido) return;

    contenido.innerHTML = `
        <h2>Registrar pago</h2>
        <p>Complete los datos para registrar el pago del comerciante.</p>

        <div class="formulario-caja">
            <label for="cajaNombre">Nombre del comerciante</label>
            <input id="cajaNombre" type="text" placeholder="Ej. Juan Pérez">

            <label for="cajaPatente">Número de patente o puesto</label>
            <input id="cajaPatente" type="text" placeholder="Ej. PAT-001 o P-15">

            <label for="cajaMonto">Monto recibido (Bs)</label>
            <input id="cajaMonto" type="number" min="0.01" step="0.01" placeholder="0.00">

            <label for="cajaMetodo">Forma de pago</label>
            <select id="cajaMetodo" onchange="alternarQRcaja()">
                <option value="Efectivo">Efectivo</option>
                <option value="QR (demostración)">Pago mediante QR (demostración)</option>
            </select>

            <section id="panelQRcaja" class="panel-qr-caja" style="display:none;">
                <h3>Escanea el QR de demostración</h3>
                <img src="qr_pago_demo.webp" alt="Código QR proporcionado para la demostración de pago">
                <p><strong>Uso académico:</strong> este QR se muestra como ejemplo. El sistema no verifica transferencias bancarias.</p>
            </section>

            <label for="cajaFecha">Fecha de pago</label>
            <input id="cajaFecha" type="date">

            <button onclick="registrarPagoCajero()">Registrar pago</button>
        </div>
        <p class="nota-caja">El registro se guardará en el historial general de pagos del sistema.</p>
    `;

    const fecha = document.getElementById("cajaFecha");
    if (fecha) fecha.value = new Date().toISOString().slice(0, 10);
}

function alternarQRcaja() {
    const metodo = document.getElementById("cajaMetodo");
    const panel = document.getElementById("panelQRcaja");
    if (metodo && panel) {
        panel.style.display = metodo.value === "QR (demostración)" ? "block" : "none";
    }
}

function registrarPagoCajero() {
    if (usuarioActivo !== "cajero") {
        alert("Acceso no autorizado.");
        return;
    }

    const nombre = document.getElementById("cajaNombre").value.trim();
    const patente = document.getElementById("cajaPatente").value.trim();
    const monto = Number(document.getElementById("cajaMonto").value);
    const fecha = document.getElementById("cajaFecha").value;

    if (!nombre || !patente || !fecha || !Number.isFinite(monto) || monto <= 0) {
        alert("Complete todos los campos con datos válidos.");
        return;
    }

    pagos.push({
        nombre,
        patente,
        monto,
        fecha,
        metodo: document.getElementById("cajaMetodo")?.value || "Efectivo",
        registradoPor: "cajero"
    });

    guardarDatos();
    const metodoRegistrado = pagos[pagos.length - 1].metodo;
    alert(metodoRegistrado === "QR (demostración)"
        ? "Pago registrado como DEMOSTRACIÓN QR. No se verificó ninguna transferencia bancaria."
        : "Pago registrado correctamente como efectivo.");

    mostrarCaja();
}

function mostrarHistorialCajero() {
    if (usuarioActivo !== "cajero") return;

    const contenido = document.getElementById("contenidoCajero");
    contenido.innerHTML = `
        <h2>Historial de pagos</h2>
        <p>Consulta de los pagos registrados. Esta pantalla es de solo lectura.</p>
        <div class="tabla-responsive">
            <table>
                <thead>
                    <tr>
                        <th>Comerciante</th>
                        <th>Patente / Puesto</th>
                        <th>Monto</th>
                        <th>Fecha</th>
                        <th>Forma de pago</th>
                    </tr>
                </thead>
                <tbody id="listaPagosCajero"></tbody>
            </table>
        </div>
        <h3 id="totalPagosCajero">Total registrado: Bs 0.00</h3>
    `;

    const lista = document.getElementById("listaPagosCajero");
    let total = 0;

    if (pagos.length === 0) {
        lista.innerHTML = '<tr><td colspan="5">Todavía no hay pagos registrados.</td></tr>';
    } else {
        lista.innerHTML = pagos.map(p => {
            total += Number(p.monto) || 0;
            return `
                <tr>
                    <td>${escaparHTML(p.nombre)}</td>
                    <td>${escaparHTML(p.patente)}</td>
                    <td>Bs ${(Number(p.monto) || 0).toFixed(2)}</td>
                    <td>${escaparHTML(p.fecha)}</td>
                    <td>${escaparHTML(p.metodo || "No especificado")}</td>
                </tr>
            `;
        }).join("");
    }

    document.getElementById("totalPagosCajero").innerText =
        "Total registrado: Bs " + total.toFixed(2);
}

function escaparHTML(valor) {
    return String(valor ?? "").replace(/[&<>"']/g, caracter => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[caracter]);
}

/* =====================================================
   PORTAL PUBLICO DEL CLIENTE
===================================================== */
function ingresarComoCliente() {
    usuarioActivo = "cliente";
    ocultarTodasLasPantallas();
    document.getElementById("sistemaCliente").style.display = "block";
    document.getElementById("mensaje").innerText = "";
    mostrarInicioCliente();
}

function mostrarInicioCliente() {
    if (usuarioActivo !== "cliente") return;

    const contenido = document.getElementById("contenidoCliente");
    contenido.innerHTML = `
        <h2>Bienvenido al portal ciudadano</h2>
        <p>Este espacio es de acceso libre. Puedes consultar los puestos municipales y comunicarte con la administración.</p>
        <div class="estadisticas">
            <div class="tarjeta tarjeta-cliente">
                <h3>Puestos registrados</h3>
                <h1>${puestos.length}</h1>
            </div>
            <div class="tarjeta tarjeta-cliente">
                <h3>Puestos disponibles</h3>
                <h1>${puestos.filter(p => (p.estado || "Disponible") === "Disponible").length}</h1>
            </div>
        </div>
        <div class="avisocliente">
            <strong>Importante:</strong> la información mostrada es de consulta. Para cambios de puestos, patentes o pagos debes acudir a la oficina municipal correspondiente.
        </div>
        <h3>¿Qué deseas hacer?</h3>
        <div class="acciones-cliente">
            <button type="button" onclick="mostrarPuestosCliente()">Consultar puestos</button>
            <button type="button" onclick="mostrarSolicitudesCliente()">Enviar solicitud</button>
            <button type="button" onclick="mostrarReporteCliente()">Reportar problema</button>
        </div>
    `;
}

function mostrarPuestosCliente() {
    if (usuarioActivo !== "cliente") return;

    const contenido = document.getElementById("contenidoCliente");

    contenido.innerHTML = `
        <h2>Consulta pública de puestos</h2>
        <p>Consulta el número, mercado, rubro y disponibilidad de los puestos registrados.</p>
        <div class="tabla-responsive">
            <table>
                <thead>
                    <tr><th>Número</th><th>Mercado</th><th>Rubro</th><th>Disponibilidad</th></tr>
                </thead>
                <tbody id="tablaPuestosCliente"></tbody>
            </table>
        </div>
        <p class="nota-caja">Se muestran datos generales. No se publica información personal de comerciantes.</p>
    `;

    const tabla = document.getElementById("tablaPuestosCliente");
    if (puestos.length === 0) {
        tabla.innerHTML = '<tr><td colspan="4">Todavía no hay puestos registrados.</td></tr>';
        return;
    }

    tabla.innerHTML = puestos.map(p => {
        const estado = p.estado || "Disponible";
        return `<tr>
            <td>${escaparHTML(p.numero)}</td>
            <td>${escaparHTML(p.mercado)}</td>
            <td>${escaparHTML(p.rubro)}</td>
            <td>${escaparHTML(estado)}</td>
        </tr>`;
    }).join("");
}

function cargarSolicitudesPublicas() {
    try {
        const valor = JSON.parse(localStorage.getItem("solicitudesPublicas") || "[]");
        return Array.isArray(valor) ? valor : [];
    } catch (e) {
        return [];
    }
}

function guardarSolicitudesPublicas(lista) {
    try {
        localStorage.setItem("solicitudesPublicas", JSON.stringify(lista));
        return true;
    } catch (e) {
        alert("No se pudo guardar la solicitud en este navegador.");
        return false;
    }
}

function crearCodigoSolicitud() {
    return "SOL-" + Date.now().toString().slice(-8);
}

function mostrarSolicitudesCliente() {
    if (usuarioActivo !== "cliente") return;

    document.getElementById("contenidoCliente").innerHTML = `
        <h2>Enviar solicitud</h2>
        <p>Completa el formulario para enviar una consulta o solicitud a la administración.</p>
        <div class="formulario-caja formulario-cliente">
            <label for="solNombre">Nombre (opcional)</label>
            <input id="solNombre" type="text" placeholder="Tu nombre">
            <label for="solContacto">Teléfono o correo de contacto (opcional)</label>
            <input id="solContacto" type="text" placeholder="Dato de contacto">
            <label for="solTipo">Tipo de solicitud</label>
            <select id="solTipo">
                <option value="Consulta general">Consulta general</option>
                <option value="Información de puestos">Información de puestos</option>
                <option value="Trámite municipal">Trámite municipal</option>
                <option value="Otro">Otro</option>
            </select>
            <label for="solDetalle">Descripción</label>
            <textarea id="solDetalle" rows="4" placeholder="Describe brevemente tu solicitud"></textarea>
            <button type="button" onclick="registrarSolicitudCliente()">Enviar solicitud</button>
        </div>
        <div id="resultadoSolicitud"></div>
    `;
}

function registrarSolicitudCliente() {
    if (usuarioActivo !== "cliente") return;

    const nombre = document.getElementById("solNombre").value.trim();
    const contacto = document.getElementById("solContacto").value.trim();
    const tipo = document.getElementById("solTipo").value;
    const detalle = document.getElementById("solDetalle").value.trim();

    if (!detalle) {
        alert("Escribe la descripción de tu solicitud.");
        return;
    }

    const solicitudes = cargarSolicitudesPublicas();
    const codigo = crearCodigoSolicitud();
    solicitudes.push({
        codigo,
        nombre,
        contacto,
        tipo,
        detalle,
        fecha: new Date().toLocaleDateString("es-BO"),
        estado: "Recibida"
    });

    if (guardarSolicitudesPublicas(solicitudes)) {
        document.getElementById("resultadoSolicitud").innerHTML =
            `<div class="avisocliente"><strong>Solicitud registrada.</strong><br>Tu código de seguimiento es: <strong>${escaparHTML(codigo)}</strong><br>Guárdalo para consultar posteriormente.</div>`;
        document.getElementById("solDetalle").value = "";
    }
}

function mostrarReporteCliente() {
    if (usuarioActivo !== "cliente") return;

    document.getElementById("contenidoCliente").innerHTML = `
        <h2>Reportar un problema</h2>
        <p>Comunica una incidencia relacionada con la limpieza, infraestructura u otros problemas del mercado.</p>
        <div class="formulario-caja formulario-cliente">
            <label for="repNombre">Nombre (opcional)</label>
            <input id="repNombre" type="text" placeholder="Tu nombre">
            <label for="repLugar">Lugar del problema</label>
            <input id="repLugar" type="text" placeholder="Ej. Pasillo central, puesto 12">
            <label for="repTipo">Tipo de problema</label>
            <select id="repTipo">
                <option value="Limpieza">Limpieza</option>
                <option value="Infraestructura">Infraestructura</option>
                <option value="Seguridad">Seguridad</option>
                <option value="Servicios básicos">Servicios básicos</option>
                <option value="Otro">Otro</option>
            </select>
            <label for="repDetalle">Descripción del problema</label>
            <textarea id="repDetalle" rows="4" placeholder="Describe lo que sucede"></textarea>
            <button type="button" onclick="registrarReporteCliente()">Enviar reporte</button>
        </div>
        <div id="resultadoReporte"></div>
    `;
}

function registrarReporteCliente() {
    if (usuarioActivo !== "cliente") return;

    const nombre = document.getElementById("repNombre").value.trim();
    const lugar = document.getElementById("repLugar").value.trim();
    const tipo = document.getElementById("repTipo").value;
    const detalle = document.getElementById("repDetalle").value.trim();

    if (!lugar || !detalle) {
        alert("Indica el lugar y describe el problema.");
        return;
    }

    const solicitudes = cargarSolicitudesPublicas();
    const codigo = crearCodigoSolicitud();
    solicitudes.push({
        codigo,
        nombre,
        contacto: "",
        tipo: "Reporte: " + tipo,
        lugar,
        detalle,
        fecha: new Date().toLocaleDateString("es-BO"),
        estado: "Recibido"
    });

    if (guardarSolicitudesPublicas(solicitudes)) {
        document.getElementById("resultadoReporte").innerHTML =
            `<div class="avisocliente"><strong>Reporte enviado correctamente.</strong><br>Código de seguimiento: <strong>${escaparHTML(codigo)}</strong></div>`;
        document.getElementById("repDetalle").value = "";
    }
}
